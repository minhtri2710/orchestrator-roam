// What the page's cases do on their server, as the session's agents or as server code.
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	sessionOf,
	ThingsList,
	until,
	type WorkspaceId,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeThing, makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { caseServer, ids, owner, testModelProvider, within } from "@earendil-works/pi-roam/v1/testing";
import { type PlanId, PlanKind, SettingsKind } from "../contract.ts";
import type { StepInput } from "../src/plan.ts";

/** A session in `team` whose agent answered a first message, as one that wrote a plan has. */
export async function talkedIn(team: WorkspaceId): Promise<WorkspaceId> {
	const server = caseServer();
	const by = await owner(server, context);
	const provider = await testModelProvider(server, { workspace: team, by, script: ["Done."] }, context);
	const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
	return server.host.root(async (ctx) => {
		const args = {
			workspace: team,
			name: "Session",
			input: { model },
			by: { kind: "person", person: by.person },
		} as const;
		const { workspace } = await makeWorkspace(await ctx.get(Things, {}), SessionWorkspace, args, ctx);
		const { list } = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
		const [row] = (await until(list, ({ rows }) => rows.length > 0, within("the agent", ctx))).rows;
		const agent = await ctx.get(AgentKind.contract, { workspace, thing: idOf(AgentKind, row!)! });
		const { conversations } = withTicks(agent, "read")!;
		const author = { kind: "plugin", plugin: ids.plugin("beowulf.orchestrator"), name: "Test" } as const;
		const control = await ctx.get(SessionControl, { session: sessionOf(workspace) });
		await control.send({ text: "Go.", author, requestId: "go", whenBusy: "steer" }, ctx);
		await until(conversations, ({ rows }) => rows[0]?.run.kind === "idle", within("the first answer", ctx));
		return workspace;
	}, context);
}

/** The session's agent writes a plan that waits for approval, as the settings of `session` then say. */
export async function written(session: WorkspaceId, thing: PlanId, goal: string, steps: StepInput[]): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "plugin", plugin: ids.plugin("beowulf.orchestrator") } as const;
		const made = await makeThing(things, SettingsKind, { workspace: session, name: "Settings", input: {}, by }, ctx);
		const settings = await ctx.get(SettingsKind.contract, { workspace: session, thing: made.thing });
		await withTicks(settings, "edit")!.set({ auto: false }, ctx);
		const plan = await ctx.get(PlanKind.contract, { workspace: session, thing });
		await withTicks(plan, "work")!.write({ goal, steps, auto: false, executor: null }, ctx);
	}, context);
}

/** The session's agent sets a goal, or writes its plan anew. */
export async function agent(
	workspace: WorkspaceId,
	thing: PlanId,
	...does: ({ task: string } | { goal: string; steps: StepInput[] })[]
): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		const plan = withTicks(await ctx.get(PlanKind.contract, { workspace, thing }), "work")!;
		for (const one of does)
			if ("task" in one) await plan.setGoal({ task: one.task, rounds: 0 }, ctx);
			else await plan.write({ ...one, auto: false, executor: null }, ctx);
	}, context);
}

/** The session's agent finishes a step. */
export async function done(workspace: WorkspaceId, thing: PlanId, step: string, proof: string): Promise<void> {
	await caseServer().host.root(async (ctx) => {
		const plan = await ctx.get(PlanKind.contract, { workspace, thing });
		await withTicks(plan, "work")!.done({ step, proof }, ctx);
	}, context);
}
