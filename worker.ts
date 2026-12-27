// The plan's tools, the gate on edit and write, the prompt sections, and goal mode's loop.
import {
	agentTool,
	type Context,
	contribute,
	defineFacet,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	reportError,
	type Self,
	str,
	union,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { conversationId, conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	type ConversationId,
	chord,
	type DocumentReader,
	GenerationTask,
	type HookApi,
	hook,
	LiveDoc,
	section,
	ToolTask,
} from "@earendil-works/pi-roam/v1/worker";
import {
	answered,
	defineTool,
	getThingWith,
	type HeldThing,
	makeAsAgents,
	SessionHarness,
	type SessionObjects,
	SessionSettings,
	Shows,
	thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { StopsDoc } from "@earendil-works/pi-roam/v1/worker/sessions";
import {
	FIRST_SETTINGS,
	GoalTask,
	PlanGoal,
	type PlanId,
	PlanKind,
	PlanState,
	Proof,
	SettingsKind,
	StepName,
	Steps,
} from "./contract.ts";
import { orchestratorPlugin } from "./plugin.ts";
import { levelModel, unused } from "./src/levels.ts";
import { SUBAGENTS } from "./src/names.ts";
import { GOAL_MAX_ROUNDS, heldBack, type Plan } from "./src/plan.ts";
import { EXECUTOR_TASK, goalAudit, goalMark, goalSection, nextFor, planSection } from "./src/prompts.ts";
import { GoalDoc, StartedDoc } from "./src/session-docs.ts";

export default defineFacet((host) => {
	contribute(host, orchestratorPlugin.id("agent"), (self) => {
		const live = new Live(self);
		const hooks = [gate(live), goalLoop(live)];
		const prompt = [
			section("plan_mode", ({ conversationId }) => live.mainText(conversationId, planSection)),
			section("goal_mode", async ({ conversationId, read }, context) =>
				(await live.goalStopped(read, context)) ? undefined : live.mainText(conversationId, goalSection),
			),
		];
		thingHarness(self, SettingsKind, (things) => {
			live.settings = things.at(-1);
			return {};
		});
		thingHarness(self, PlanKind, (things, objects) => {
			// The session's own: a plan at a place above is not this session's.
			live.held = things.findLast(({ depth }) => depth === 0);
			return {
				description:
					"Plans: write a change as steps with checks, run them in order with proof while people comment and approve; goal mode.",
				instructions: INSTRUCTIONS,
				tools: planTools(live, objects),
				...(live.held === undefined ? {} : { hooks, prompt }),
				// A Stop whose worker closed before it ended the goal.
				effect: async (h, context) => {
					await live.endStoppedGoal(h, context).catch((error) => {
						// The next request finds it too.
						if (context.abortSignal?.aborted !== true)
							reportError("orchestrator: ending a goal a person stopped", error, context);
					});
				},
			};
		});
	});
});

const INSTRUCTIONS = [
	"write: when a person asks for a plan, or while plan mode is on, before any change. Follow the answer's next.",
	"goal: when a person writes /goal <task>; then work on it. /goal off: task null.",
	"/grill-me <task>: read the code, then ask one question at a time, with your recommendation, until you agree.",
].join("\n");

/** What the session holds now: its plan, the settings in effect, which conversation is the main one. */
class Live {
	held: HeldThing<typeof PlanKind> | undefined;
	settings: HeldThing<typeof SettingsKind> | undefined;
	readonly #session;
	readonly #harness;

	constructor(self: Self<PiRoamPrincipal>) {
		this.#session = self.registry(SessionSettings);
		this.#harness = self.registry(SessionHarness);
	}

	get plan(): Plan | undefined {
		return this.held && withTicks(this.held.ref, "read")?.plan.value;
	}

	get choices() {
		return (this.settings && withTicks(this.settings.ref, "read")?.settings.value) ?? FIRST_SETTINGS;
	}

	isMain(id: ConversationId): boolean {
		const now = this.#session.value;
		return now?.known === true && now.main === conversationKey(id);
	}

	/** Whether a subagent works now: its report starts the main conversation's next run. */
	async subagentWorks(api: HookApi, context: Context): Promise<boolean> {
		const now = this.#session.value;
		if (now?.known !== true) return false;
		for (const [key, { name, archived }] of now.conversations) {
			if (name === undefined || archived) continue;
			if ((await api.snapshot(LiveDoc, conversationId(key), context))?.run !== undefined) return true;
		}
		return false;
	}

	/** Keeps which plan is there as subagent `name` is started, and whether `task` gives it that plan to carry out. */
	async starting(name: string, task: unknown, context: Context): Promise<void> {
		const { plan } = this;
		const now = this.#session.value;
		if (plan === undefined) return;
		if (now?.known !== true) throw new Error("The session's subagents are not loaded: try again.");
		// The name is taken: this start is refused, or repeated after a restart.
		for (const one of now.conversations.values()) if (one.name === name && !one.archived) return;
		await this.#durable.commit(async (tx) => {
			const { plans } = await tx.doc(StartedDoc);
			const runs = typeof task === "string" && task.includes(EXECUTOR_TASK);
			if (["plan", "execute"].includes(plan.phase) && plan.steps.length > 0) plans[name] = { rev: plan.rev, runs };
			// An archived one's, whose name this one takes.
			else delete plans[name];
		}, context);
	}

	/** The plan subagent `id` was started under (see `StartedDoc`); undefined: under none, or it is no subagent. */
	async planOf(id: ConversationId, read: DocumentReader, context: Context) {
		const now = this.#session.value;
		const name = now?.known === true ? now.conversations.get(conversationKey(id))?.name : undefined;
		if (name === undefined) return undefined;
		// The name `nextFor` gives the one that carries a plan out.
		const rev = /^plan-(\d+)$/.exec(name)?.[1];
		return rev === undefined
			? (await read.snapshot(StartedDoc, context))?.plans[name]
			: { rev: Number(rev), runs: true };
	}

	get #durable() {
		const open = this.#harness.value;
		if (open === undefined) throw new Error("The session is not open yet: try again.");
		return open.durable;
	}

	/** Keeps goal `task` with the Stops conversation `id` had by now. */
	async goalSet(task: string | null, id: ConversationId, context: Context): Promise<void> {
		await this.#durable.commit(async (tx) => {
			const goal = task === null ? null : { task, conversation: id, stops: (await tx.doc(StopsDoc, id)).count };
			(await tx.doc(GoalDoc)).goal = goal;
		}, context);
	}

	/** Whether a person stopped the conversation since the goal there now was set. */
	async goalStopped(read: Pick<DocumentReader, "snapshot">, context: Context): Promise<boolean> {
		const goal = (await read.snapshot(GoalDoc, context))?.goal;
		if (goal == null || goal.task !== this.plan?.until?.task) return false;
		return ((await read.snapshot(StopsDoc, goal.conversation, context))?.count ?? 0) > goal.stops;
	}

	async endStoppedGoal(read: Pick<DocumentReader, "snapshot">, context: Context): Promise<boolean> {
		if (!(await this.goalStopped(read, context))) return false;
		await this.act((plan, ctx) => plan.setGoal({ task: null, rounds: 0 }, ctx), context);
		return true;
	}

	/** Refuses the subagent of an earlier plan, whose steps may have the same ids. */
	async notStale(id: ConversationId, read: DocumentReader, context: Context): Promise<void> {
		const of = await this.planOf(id, read, context);
		if (of !== undefined && of.rev !== this.plan?.rev) throw new Error(of.runs ? REPLACED : NOT_YOURS);
	}

	mainText(id: ConversationId, text: (plan: Plan) => string | undefined): string | undefined {
		const { plan } = this;
		return plan && this.isMain(id) ? text(plan) : undefined;
	}

	/** Runs `call` on the session's plan as its agents. */
	act<T>(call: (plan: Awaited<ReturnType<typeof working>>, ctx: Ctx) => Promise<T>, context: Context): Promise<T> {
		const thing = this.held?.thing;
		if (thing === undefined) throw new Error("This session has no plan yet: write one first");
		return chord(async (ctx) => call(await working(thing, ctx), ctx), context);
	}
}

const REPLACED = "A new plan replaced the one you were given: stop, and report what you did";
const NOT_YOURS =
	"You were started under an earlier plan, so you can't mark this one's steps or drop it: report to the main agent";

type Ctx = Parameters<Parameters<typeof chord>[0]>[0];
const working = (thing: PlanId, ctx: Ctx) => getThingWith(PlanKind, thing, "work", ctx);

const SPAWN = `${SUBAGENTS}spawn`;

/** Keeps which plan a subagent is started under. Holds edits and writes back while plan mode is on and no plan lets them run, also those a script makes. */
function gate(live: Live) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			if (call.name === SPAWN && typeof call.arguments.name === "string") {
				await live.starting(call.arguments.name, call.arguments.task, context);
				return undefined;
			}
			if (call.name !== "edit" && call.name !== "write") return undefined;
			const { plan } = live;
			if (plan === undefined) return { block: "The session's plan is not loaded: try again." };
			const of = await live.planOf(api.conversationId, api, context);
			if (of?.runs && of.rev < plan.rev) return { block: REPLACED };
			const block = heldBack(plan, live.isMain(api.conversationId));
			return block === undefined ? undefined : { block };
		},
	});
}

/** Goal mode: an answer that does not mark the goal complete is followed by an audit, at most `GOAL_MAX_ROUNDS` times. */
function goalLoop(live: Live) {
	const end = (context: Context) => live.act((plan, ctx) => plan.setGoal({ task: null, rounds: 0 }, ctx), context);
	return hook(GenerationTask, {
		onYield: async (answer, api, context) => {
			const { plan } = live;
			if (plan?.until == null || !live.isMain(api.conversationId)) return undefined;
			if (await live.endStoppedGoal(api, context)) return undefined;
			const text = answer.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
			const mark = goalMark(text);
			if (mark === "blocked") return undefined;
			// A subagent's report, or a person's approval, starts the next run.
			const waits = plan.on && plan.phase === "plan" && plan.steps.length > 0;
			if (mark === undefined && (waits || (await live.subagentWorks(api, context)))) return undefined;
			const { task, rounds } = plan.until;
			// The same number when the hook runs again after a restart.
			const round = await api.memo(orchestratorPlugin.id("round"), rounds + 1, context);
			if (mark === "complete" || round > GOAL_MAX_ROUNDS) {
				await end(context);
				return undefined;
			}
			const { until } = await live.act((now, ctx) => now.setGoal({ task, rounds: round }, ctx), context);
			if (until?.task !== task) return undefined;
			return { kind: "continue", continue: goalAudit(task, round) };
		},
		onRunEnd: async (run, api, context) => {
			const stopped = run.kind === "unanswered" ? run.reason === "aborted" : run.cut === "aborted";
			if (stopped && live.plan?.until != null && live.isMain(api.conversationId)) await end(context);
		},
	});
}

const named = (verb: string) => agentTool(PlanKind.name, verb);
const Next = obj({ phase: str(), next: str() });
const answer = (plan: Plan, note = "") => answered({ phase: plan.phase as string, next: note + nextFor(plan) });

function planTools(live: Live, { here, given }: SessionObjects) {
	let making: Promise<PlanId> | undefined;
	/** The session's plan, made when there is none, once for calls at the same time. */
	const ensured = async (context: Context): Promise<PlanId> => {
		if (live.held !== undefined) return live.held.thing;
		making ??= made(context).finally(() => {
			making = undefined;
		});
		return making;
	};
	// Off until a plan is written, which turns plan mode on.
	const made = async (context: Context): Promise<PlanId> => {
		const thing = await chord(
			(ctx) => makeAsAgents(here, undefined, PlanKind, { name: "Plan", input: { on: false } }, ctx),
			context,
		);
		await given(PlanKind, thing, context);
		return thing;
	};
	return [
		defineTool({
			name: named("write"),
			scope: "main",
			description:
				"Writes the session's plan, replacing the one there, and shows it beside the conversation. Each step is a problem, not a recipe: " +
				"`task` the problem and its observable outcome, `files` where to look first, `verify` the checks that prove it, " +
				"`replanIf` findings that break the plan. Answers `{ phase, next }`: do what `next` says.",
			parameters: obj({ goal: PlanGoal, steps: Steps }),
			structuredOutputSchema: Next,
			execute: async (plan, api, context) => {
				const { auto, executor: chosen } = live.choices;
				const executor =
					chosen !== null && "level" in chosen ? await levelModel(chosen.level, api, context) : chosen;
				const thing = await ensured(context);
				const note =
					chosen !== null && "level" in chosen && executor === null
						? `${unused(chosen.level, "no subagent runs this plan")} `
						: "";
				return answer(
					await chord(async (ctx) => {
						const written = await (await working(thing, ctx)).write({ ...plan, auto, executor }, ctx);
						await (await ctx.get(Shows, {})).show({ thing }, ctx);
						return written;
					}, context),
					note,
				);
			},
		}),
		defineTool({
			name: named("read"),
			description:
				"Reads the session's plan: goal, steps with their status and proof, phase; null without one. Tells the main agent what comes `next`.",
			parameters: obj({}),
			structuredOutputSchema: obj({ plan: union([PlanState, nul()]), next: opt(str()) }),
			replay: "safe",
			execute: async (_args, api) => {
				const next = live.mainText(api.conversationId, nextFor);
				return answered({ plan: live.plan ?? null, ...(next === undefined ? {} : { next }) });
			},
		}),
		defineTool({
			name: named("done"),
			description:
				"Marks the running step done with the proof you saw: commands with exit status, files with lines. The next step starts. Answers `{ phase, next }`.",
			parameters: obj({ step: StepName, proof: Proof }),
			structuredOutputSchema: Next,
			execute: async (step, api, context) => {
				await live.notStale(api.conversationId, api, context);
				if (live.plan?.phase === "execute" && live.plan.executor !== null && live.isMain(api.conversationId))
					throw new Error("A subagent runs this plan and marks its steps done: send it a message to go on");
				return answer(await live.act((plan, ctx) => plan.done(step, ctx), context));
			},
		}),
		defineTool({
			name: named("replan"),
			description: "Drops the running plan because something it relies on is not true. Then a new one is written.",
			parameters: obj({ reason: Proof }),
			structuredOutputSchema: Next,
			execute: async (args, api, context) => {
				await live.notStale(api.conversationId, api, context);
				return answer(await live.act((plan, ctx) => plan.replan(args, ctx), context));
			},
		}),
		defineTool({
			name: named("finish"),
			scope: "main",
			description: "Closes a plan in review once the result is proven against its goal.",
			parameters: obj({ proof: Proof }),
			structuredOutputSchema: Next,
			execute: async (args, _api, context) => answer(await live.act((plan, ctx) => plan.finish(args, ctx), context)),
		}),
		defineTool({
			name: named("goal"),
			scope: "main",
			description:
				`Goal mode, only when a person asks: with \`task\` you are sent on, up to ${GOAL_MAX_ROUNDS} times, until you prove it is met; null ends it. ` +
				"End your reply with GOAL_COMPLETE, or GOAL_BLOCKED when only the person can help, alone on its last line.",
			parameters: obj({ task: union([GoalTask, nul()]) }),
			structuredOutputSchema: obj({ goal: union([str(), nul()]) }),
			execute: async ({ task }, api, context) => {
				const thing = await ensured(context);
				// First: a Stop from here on ends this goal.
				await live.goalSet(task, api.conversationId, context);
				await chord(async (ctx) => (await working(thing, ctx)).setGoal({ task, rounds: 0 }, ctx), context);
				return answered({ goal: task });
			},
		}),
	];
}
