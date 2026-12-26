// What the server decides itself, whoever calls: the plan held as a session's worker or a person, past the tools.
import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type IdOf,
	type PiRoamPrincipal,
	type Static,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import { ids, type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { type PlanId, PlanKind, type Settings, SettingsKind, SettingsKindV1, SettingsV1 } from "../contract.ts";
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
	const set = (next: Partial<Settings>) =>
		k.host.root(async (ctx) => {
			const ref = await ctx.get(SettingsKind.contract, { workspace: place, thing: settings });
			await withTicks(ref, "edit")!.set(next, ctx);
		}, context);
	await set({ auto: false, executor });
	const waiting = await written();
	assert.deepEqual([waiting.phase, waiting.executor], ["plan", executor]);
	await set({ auto: true, executor: null });
	assert.deepEqual([(await written()).phase, (await written()).executor], ["execute", null]);
	await set({ executor: { level: "hard" } });
	assert.equal((await written()).executor, null, "the level has no model");
	const ofLevel = await asAgents(plan, (work, ctx) => work.write({ ...OWN, executor }, ctx));
	assert.deepEqual(ofLevel.executor, executor);
	await k.things.remove({ workspace: place, thing: settings }, context);
});

it("loads settings stored before levels, and shows a level to a page from then as no model", async () => {
	const Stored = orchestratorPlugin.thingValue(SettingsKindV1, "choices", {
		version: 1,
		schema: SettingsV1,
		empty: { auto: true, executor: null } as Static<typeof SettingsV1>,
	});
	const before = defineFacet((host) => {
		thingServer(host, SettingsKindV1, {
			values: [Stored],
			making: async ({ thing }, ctx) => {
				await Stored.start(thing, { auto: false, executor }, ctx);
			},
			implement: ({ thing, self }) => ({ settings: () => Stored.at(self, thing).value }) as never,
		});
	});
	const root = fileURLToPath(new URL("../", import.meta.url));
	const old = await kindServer({ name: orchestratorPlugin.name, root, server: before }, SettingsKind, context);
	try {
		const thing = await old.thingIn(old.pi, "Old", {});
		await old.world.reload(orchestratorPlugin.name, context, server);
		await old.host.root(async (ctx) => {
			const at = { workspace: old.pi, thing };
			const now = await ctx.get(SettingsKind.contract, at);
			assert.deepEqual(withTicks(now, "read")!.settings.value, { auto: false, executor });
			await withTicks(now, "edit")!.set({ executor: { level: "easy" } }, ctx);
			const page = await ctx.get(SettingsKindV1.contract, at);
			assert.deepEqual(withTicks(page, "read")!.settings.value, { auto: false, executor: null });
			await withTicks(page, "edit")!.set({ auto: true }, ctx);
			assert.deepEqual(withTicks(now, "read")!.settings.value, { auto: true, executor: { level: "easy" } });
		}, context);
		assert.deepEqual(old.world.errors, []);
	} finally {
		await old.close();
	}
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
