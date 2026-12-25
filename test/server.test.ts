// What the server decides itself, whoever calls: the plan held as a session's worker or a person, past the tools.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	type IdOf,
	type PiRoamPrincipal,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { ids, type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { type PlanId, PlanKind, SettingsKind } from "../contract.ts";
import { orchestratorPlugin } from "../plugin.ts";
import server from "../server.ts";
import type { Plan } from "../src/plan.ts";

type Call = Ctx<PiRoamPrincipal>;
type Ref = Awaited<ReturnType<typeof refOf>>;
const refOf = (ctx: Call, workspace: WorkspaceId, thing: PlanId) => ctx.get(PlanKind.contract, { workspace, thing });
const workOf = (ref: Ref) => withTicks(ref, "work");
type Work = NonNullable<ReturnType<typeof workOf>>;

const STEPS = [
	{ id: "a", task: "First" },
	{ id: "b", task: "Second" },
];
const OWN = { goal: "G", steps: STEPS, auto: true, executor: null };
const executor = { provider: "p", model: "m", thinking: "low" } as unknown as ModelChoice;
const session = ids.session("s1");
let k: KindServer<typeof PlanKind>;
let place: WorkspaceId;

before(async () => {
	const root = fileURLToPath(new URL("../", import.meta.url));
	k = await kindServer({ name: orchestratorPlugin.name, root, server }, PlanKind, context);
	place = await k.workspace(session);
});
after(() => k?.close());

/** Calls `plan` as the session's agents; its state after. */
const asAgents = (plan: PlanId, act: (work: Work, ctx: Call) => Promise<unknown>): Promise<Plan> =>
	k.holding({ kind: "worker", session }, place, plan, async (ref, ctx) => {
		const work = workOf(ref as Ref)!;
		await act(work, ctx);
		return work.plan.value as Plan;
	});

it("takes approval and the model from the settings in effect, whatever the worker says", async () => {
	const plan = await k.thingIn(place, "Plan");
	const written = () => asAgents(plan, (work, ctx) => work.write(OWN, ctx));
	assert.equal((await written()).phase, "execute", "no settings here: plans run at once");

	const { person } = await k.person("Ann");
	const by = { kind: "person", person } as const;
	const made = { kind: SettingsKind.name, name: "Orchestrator", workspace: place, input: {}, by };
	const settings = (await k.things.make(made, context)) as IdOf<typeof SettingsKind>;
	const set = (next: { auto?: boolean; executor?: ModelChoice | null }) =>
		k.host.root(async (ctx) => {
			const ref = await ctx.get(SettingsKind.contract, { workspace: place, thing: settings });
			await withTicks(ref, "edit")!.set(next, ctx);
		}, context);
	await set({ auto: false, executor });
	const waiting = await written();
	assert.deepEqual([waiting.phase, waiting.executor], ["plan", executor]);
	await set({ auto: true, executor: null });
	assert.deepEqual([(await written()).phase, (await written()).executor], ["execute", null]);
	await k.things.remove({ workspace: place, thing: settings }, context);
});

it("sends no goal on that ended meanwhile", async () => {
	const plan = await k.thingIn(place, "Goal");
	await asAgents(plan, (work, ctx) => work.setGoal({ task: "ship it", rounds: 0 }, ctx));
	const on = await asAgents(plan, (work, ctx) => work.setGoal({ task: "ship it", rounds: 1 }, ctx));
	assert.deepEqual(on.until, { task: "ship it", rounds: 1 });
	await asAgents(plan, (work, ctx) => work.setGoal({ task: null, rounds: 0 }, ctx));
	const late = await asAgents(plan, (work, ctx) => work.setGoal({ task: "ship it", rounds: 2 }, ctx));
	assert.equal(late.until, null);
});
