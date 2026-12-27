import {
	BACKGROUND_CONTEXT,
	type Ctx,
	callerKeyOf,
	contribute,
	defineFacet,
	idOf,
	int,
	invalid,
	isChordError,
	map,
	method,
	obj,
	type PiRoamPrincipal,
	reportError,
	str,
	ThingId,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Gives, ServerRuntime, thingServer, WorkspaceKindOf } from "@earendil-works/pi-roam/v1/server";
import { FIRST_SETTINGS, type PlanId, PlanKind, PlanState, Settings, SettingsKind } from "./contract.ts";
import { orchestratorPlugin } from "./plugin.ts";
import {
	approvePlan,
	clearNotes,
	completeStep,
	dropPlan,
	finishPlan,
	NO_PLAN,
	noteStep,
	notesOf,
	type Plan,
	setMode,
	unapprovePlan,
	withNotes,
	writePlan,
} from "./src/plan.ts";
import { approvedText, notesMessage } from "./src/prompts.ts";
import { sendAs, sessionSend } from "./src/send.ts";
import { type Approval, serveUntold, Untold } from "./src/untold.ts";

const PlanValue = orchestratorPlugin.thingValue(PlanKind, "state", { version: 1, schema: PlanState, empty: NO_PLAN });
const SettingsValue = orchestratorPlugin.thingValue(SettingsKind, "choices", {
	version: 2,
	schema: Settings,
	empty: FIRST_SETTINGS,
	migrate: (old) => old as Settings,
});

/** Drops notes of a plan that its agent heard. Server code only: it checks no caller. */
const SentNotes = orchestratorPlugin.local("sent-notes", {
	version: 1,
	params: { plan: ThingId },
	members: { clear: method(obj({ rev: int(), notes: map(str()) })) },
});

/** Tells an approval that a server left untold when it stopped, unless it was never saved or the plan moved on. */
async function tellLeft(id: string, approval: Approval, root: Ctx<PiRoamPrincipal>): Promise<void> {
	const { workspace, rev, person, name } = approval;
	const rowsOf = async () => {
		const { list } = await root.get(ThingsList, { workspace, kind: PlanKind.name, from: "" });
		return (await until(list, () => true, root)).rows;
	};
	const rows = await rowsOf().catch((error) => {
		// Its session was removed.
		if (isChordError(error, "forbidden")) return [];
		throw error;
	});
	const row = rows.find(({ thing }) => thing === approval.plan);
	if (row !== undefined) {
		const thing = idOf(PlanKind, row)!;
		const held = await root.get(PlanKind.contract, { workspace, thing });
		const plan = withTicks(held, "read")!.plan.value as Plan;
		// Read after the plan: an approval saved meanwhile has put its own entry in place of this one, and tells it.
		const untold = await root.get(Untold, {});
		const there = untold.approvals.value[id] !== undefined;
		if (
			there &&
			plan.rev === rev &&
			plan.phase === "execute" &&
			plan.steps.every(({ status }) => status !== "done")
		) {
			// The notes it was made with: the agent may have heard it, and one written since is in no message.
			const told = withNotes(plan, untold.notes.value[id]?.notes ?? {});
			await sendAs({ person, name }, workspace, id, approvedText(told), root);
			await (await root.get(SentNotes, { plan: thing })).clear({ rev, notes: notesOf(told) }, root);
		}
	}
	await (await root.get(Untold, {})).drop({ id }, root);
}

export default defineFacet((host) => {
	serveUntold(host);
	host.serve(SentNotes, ({ plan }, self) => {
		const stored = PlanValue.at(self, plan as PlanId);
		return {
			clear: ({ rev, notes }, ctx) =>
				stored.update((now) => {
					const plan = JSON.parse(JSON.stringify(now)) as Plan;
					return clearNotes(plan, withNotes({ ...plan, rev }, notes));
				}, ctx),
		};
	});
	contribute(host, orchestratorPlugin.id("tell-left"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (live) => {
			await runtime.value.host.root(async (root) => {
				const left = Object.entries((await root.get(Untold, {})).approvals.value);
				await Promise.all(
					left.map(([id, approval]) =>
						tellLeft(id, approval, root).catch((error) => {
							// It stays there for the next start.
							if (live.abortSignal?.aborted !== true)
								reportError("orchestrator: telling an approval left by a stopped server", error, live);
						}),
					),
				);
			}, live);
		});
	});
	/** The notes on their way to an agent, by plan: a second send waits for them, then finds none left. */
	const sending = new Map<PlanId, Promise<unknown>>();
	/** The approvals being saved, by plan: the next waits, so that only the one that is saved has an entry. */
	const saving = new Map<PlanId, Promise<unknown>>();
	thingServer(host, PlanKind, {
		values: [PlanValue],
		implement: ({ thing, workspace, caller, self }) => {
			const stored = PlanValue.at(self, thing);
			const given = self.get(Gives, { workspace, callerKey: callerKeyOf(caller) }).answers;
			const place = self.get(WorkspaceKindOf, { workspace }).kind;
			const runtime = self.registry(ServerRuntime);
			const untold = self.get(Untold, {});
			const moved = (plan: typeof stored.value.value, move: (plan: Plan) => Plan) => {
				try {
					// A plain copy: the moves share parts of the plan, which a live draft may not outlive.
					return move(JSON.parse(JSON.stringify(plan)) as Plan);
				} catch (error) {
					throw invalid("args", `orchestrator: ${(error as Error).message}`);
				}
			};
			const change = async (move: (plan: Plan) => Plan, ctx: Parameters<typeof stored.update>[1]) => {
				let next = NO_PLAN;
				await stored.update((plan) => {
					next = moved(plan, move);
					return next;
				}, ctx);
				return next;
			};
			const sender = (ctx: Parameters<typeof stored.update>[1]) =>
				sessionSend({ host: runtime.value.host, workspace, thing, given, place }, ctx);
			/** The settings in effect here: the nearest not hidden; the first ones without any. */
			const choices = (ctx: Parameters<typeof stored.update>[1]) =>
				runtime.value.host.root(async (root) => {
					const { list } = await root.get(ThingsList, { workspace, kind: SettingsKind.name, from: "" });
					const row = (await until(list, () => true, root)).rows.findLast(({ hidden }) => !hidden);
					if (row === undefined) return FIRST_SETTINGS;
					const settings = await root.get(SettingsKind.contract, { workspace, thing: idOf(SettingsKind, row)! });
					return withTicks(settings, "read")!.settings.value;
				}, ctx);
			return {
				plan: () => stored.value,
				write: async ({ goal, steps, executor: ofLevel }, ctx) => {
					const { auto, executor: chosen } = await choices(ctx);
					const executor = chosen !== null && "level" in chosen ? ofLevel : chosen;
					return change((plan) => writePlan(plan, { goal, steps, auto, executor }), ctx);
				},
				done: ({ step, proof }, ctx) => change((plan) => completeStep(plan, step, proof), ctx),
				replan: ({ reason }, ctx) => change((plan) => dropPlan(plan, reason), ctx),
				finish: ({ proof }, ctx) => change((plan) => finishPlan(plan, proof), ctx),
				// A later round goes on with the goal there, and starts none that ended meanwhile.
				setGoal: ({ task, rounds }, ctx) =>
					change((plan) => {
						if (rounds > 0 && plan.until?.task !== task) return plan;
						return { ...plan, until: task === null ? null : { task, rounds } };
					}, ctx),
				setMode: async ({ on }, ctx) => {
					await change((plan) => setMode(plan, on), ctx);
					return null;
				},
				note: async ({ step, text }, ctx) => {
					await change((plan) => noteStep(plan, step, text.trim()), ctx);
					return null;
				},
				sendNotes: async ({ rev }, ctx) => {
					const { send } = await sender(ctx);
					const deliver = async () => {
						const plan = await change((now) => {
							if (now.rev !== rev) throw new Error("The plan changed since you read it");
							return now;
						}, ctx);
						const text = notesMessage(plan);
						if (text === undefined) return;
						await send(text);
						// Not on the caller's context: notes that were heard go, also when their sender left meanwhile.
						await runtime.value.host.root(
							(root) => change((now) => clearNotes(now, plan), root),
							BACKGROUND_CONTEXT,
						);
					};
					const mine = (sending.get(thing) ?? Promise.resolve()).catch(() => {}).then(deliver);
					sending.set(thing, mine);
					try {
						await mine;
					} finally {
						if (sending.get(thing) === mine) sending.delete(thing);
					}
					return null;
				},
				approve: async ({ rev }, ctx) => {
					const { by, send } = await sender(ctx);
					const id = uuidv7();
					const drop = () => runtime.value.host.root((root) => untold.drop({ id }, root), BACKGROUND_CONTEXT);
					let on = true;
					const save = async (): Promise<Plan> => {
						// Before the entry: a press that approves nothing must leave none.
						const notes = notesOf(moved(stored.value.value, (now) => approvePlan(now, rev)));
						await untold.put({ id, approval: { plan: thing, workspace, rev, ...by }, notes }, ctx);
						let same = true;
						const saved = await change((now) => {
							on = now.on;
							const next = approvePlan(now, rev);
							same = JSON.stringify(notesOf(now)) === JSON.stringify(notes);
							return same ? next : now;
						}, ctx).catch(async (error) => {
							await drop();
							throw error;
						});
						// A note came in between: the approval goes with it.
						return same ? saved : save();
					};
					const mine = (saving.get(thing) ?? Promise.resolve()).catch(() => {}).then(save);
					saving.set(thing, mine);
					const plan = await mine.finally(() => {
						if (saving.get(thing) === mine) saving.delete(thing);
					});
					try {
						await send(approvedText(plan), id);
					} catch (error) {
						// The agent heard nothing, so the button must stay.
						await runtime.value.host.root(
							(root) => change((now) => unapprovePlan(now, rev, on), root),
							BACKGROUND_CONTEXT,
						);
						await drop();
						throw error;
					}
					await runtime.value.host.root(
						(root) => change((now) => clearNotes(now, plan), root),
						BACKGROUND_CONTEXT,
					);
					await drop();
					return null;
				},
				stopGoal: async (_args, ctx) => {
					await change((plan) => ({ ...plan, until: null }), ctx);
					return null;
				},
			};
		},
		// Made by a person, it turns plan mode on; the agent's goal tool makes one with it off.
		making: ({ thing, input }, ctx) =>
			PlanValue.start(thing, { ...NO_PLAN, on: input.on ?? true }, ctx).then(() => {}),
	});
	thingServer(host, SettingsKind, {
		accepts: {
			1: {
				// A holder from before levels sees none chosen.
				state: {
					settings: ({ auto, executor }) => ({
						auto,
						executor: executor !== null && "level" in executor ? null : executor,
					}),
				},
				methods: { set: { args: (old) => old } },
			},
		},
		values: [SettingsValue],
		implement: ({ thing, self }) => {
			const stored = SettingsValue.at(self, thing);
			return {
				settings: () => stored.value,
				set: (next, ctx) => stored.update((now) => ({ ...now, ...next }), ctx),
			};
		},
	});
});
