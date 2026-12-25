// The whole flow on a real server and session worker: with auto off a plan waits, its edits held back; a person sends a
// note, the server restarts, the person approves, and the agent runs the plan and changes the file.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type AnyKind,
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	type WorkspaceId,
	withCancel,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { Project } from "@earendil-works/pi-roam/v1/coding";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { PlanKind, SettingsKind } from "../contract.ts";
import type { Plan } from "../src/plan.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const T = "tools.beowulf__orchestrator__plan__";
const EDIT = 'await tools.write({ path: "made.txt", content: "x" })';

let t: TestServer;
let folder: string;
let owner: PagePerson;
beforeEach(async () => {
	folder = await mkdtemp(join(tmpdir(), "orchestrator-"));
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});
afterEach(async () => {
	await t?.close(context);
	await rm(folder, { recursive: true, force: true });
});

const as = async <R>(fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<R>): Promise<R> =>
	(await t.client(owner, context)).root(fn, context);

async function thingIn<K extends AnyKind>(Kind: K, workspace: WorkspaceId, ctx: Ctx<PiRoamPrincipal>) {
	const things = await ctx.get(ThingsList, { workspace, kind: Kind.name, from: "" });
	const { rows } = await until(things.list, (list) => list.rows.length > 0, within(`a ${Kind.name}`, ctx));
	return idOf(Kind, rows[0]!)!;
}

async function steering(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await thingIn(PlanKind, session, ctx);
	return withTicks(await ctx.get(PlanKind.contract, { workspace: session, thing }), "steer")!;
}

const planWhen = (session: SessionId, what: string, done: (plan: Plan) => boolean) =>
	as(async (ctx) => (await until((await steering(session, ctx)).plan, done, within(what, ctx))) as Plan);

/** Waits for the agent's answer `text` in the session's main conversation; everything it holds, as JSON. */
const answered = (session: SessionId, text: string) =>
	as(async (ctx) => {
		const read = withTicks(await mainOf(session, ctx), "read")!;
		const view = await until(read.view, (now) => JSON.stringify(now ?? "").includes(text), within(text, ctx));
		return JSON.stringify(view);
	});

async function mainOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>) {
	const thing = await thingIn(AgentKind, session, ctx);
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** A session whose model answers with `script`, under these settings, sent "Go."; `runner` is another model's script. */
async function working(script: string[], auto: boolean, runner?: string[]): Promise<SessionId> {
	const by = { kind: "person", person: owner.person } as const;
	const { home, pi } = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const top = await things.pi({}, ctx);
		const input = { folder: ids.folder(folder) };
		const made = await makeWorkspace(things, Project, { workspace: top, name: "Home", input, by }, ctx);
		return { home: made.workspace, pi: top };
	}, context);
	const modelOf = async (answers: string[]) => ({
		provider: await testModelProvider(t, { workspace: home, by: owner, script: answers }, context),
		model: ids.model("faux-1"),
		thinking: "off" as const,
	});
	const executor = runner === undefined ? null : await modelOf(runner);
	const model = await modelOf(script);
	await as(async (ctx) => {
		const thing = await thingIn(SettingsKind, pi, ctx);
		const edit = withTicks(await ctx.get(SettingsKind.contract, { workspace: pi, thing }), "edit")!;
		await edit.set({ auto, executor }, ctx);
	});
	const session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const input = { model };
		const made = await makeWorkspace(things, SessionWorkspace, { workspace: home, name: "Work", input, by }, ctx);
		return sessionOf(made.workspace);
	}, context);
	await as(async (ctx) => {
		const feed = withTicks(await mainOf(session, ctx), "send")!;
		await feed.submit({ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	return session;
}

const script = (code: string) => callAnswer("codemode", { code });
const WRITE = `${T}write({ goal: "G", steps: [{ id: "a", task: "Make made.txt" }] })`;

it("waits for approval, takes notes, survives a restart, then runs", async () => {
	const session = await working(
		[
			script(`return await ${WRITE}`),
			script(`${EDIT}; return 1`),
			"Planned.",
			"Noted.",
			script(`${EDIT}; return await ${T}done({ step: "a", proof: "made.txt is there" })`),
			"Finished.",
		],
		false,
	);
	const held = await answered(session, "Planned.");
	assert.ok(held.includes("Plan mode is on: files are read-only"), "the edit is held back");
	assert.equal(existsSync(join(folder, "made.txt")), false);
	const waiting = await planWhen(session, "the plan", ({ steps }) => steps.length === 1);
	assert.equal(waiting.phase, "plan");

	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		await steer.note({ step: "a", text: "Keep it small" }, ctx);
		await steer.sendNotes({ rev: waiting.rev }, ctx);
	});
	const noted = await answered(session, "Noted.");
	assert.ok(noted.includes("- a [pending]: Keep it small"), "the note reached the agent");
	await planWhen(session, "the note gone", ({ steps }) => steps[0]?.note === undefined);

	t = await t.restart(context);
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		await assert.rejects(steer.approve({ rev: waiting.rev + 1 }, ctx), /changed since you read it/);
		await steer.approve({ rev: waiting.rev }, ctx);
	});
	const complete = await planWhen(session, "the end", ({ phase }) => phase === "complete");
	assert.equal(complete.steps[0]?.proof, "made.txt is there");
	assert.ok(existsSync(join(folder, "made.txt")));
	await answered(session, "Finished.");
});

it("takes an approval back that the agent never heard of, with plan mode as it was, also when the person left", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Approved."], false);
	await answered(session, "Planned.");
	await as(async (ctx) => (await steering(session, ctx)).setMode({ on: false }, ctx));
	// Its worker starts anew, so the person is gone before the agent is told.
	t = await t.restart(context);
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		const caller = withCancel(ctx);
		const approving = steer.approve({ rev: 1 }, caller.context);
		approving.catch(() => {});
		await until(steer.plan, ({ phase }) => phase === "execute", within("the approval", ctx));
		caller.cancel(new Error("left"));
		await assert.rejects(approving);
	});
	const plan = await planWhen(session, "it taken back", ({ phase }) => phase === "plan");
	assert.deepEqual([plan.on, plan.steps[0]?.status], [false, "pending"]);
});

it("follows the plan within one script: a dropped plan holds edits, the next one lets them through", async () => {
	const tried = '(await tools.write({ path: "made.txt", content: "x" }).then(() => "ran", () => "held"))';
	const session = await working(
		[
			script(
				`await ${WRITE}; const first = ${tried}; await ${T}replan({ reason: "wrong" }); const dropped = ${tried}; ` +
					`await ${WRITE}; return "tried:" + [first, dropped, ${tried}].join()`,
			),
			"Finished.",
		],
		true,
	);
	assert.ok((await answered(session, "Finished.")).includes("tried:ran,held,ran"));
});

it("gives the plan to a subagent on the chosen model, holds the main agent's edits back, then reviews", async () => {
	const session = await working(
		[
			script(
				`const { next } = await ${WRITE}; const from = next.indexOf("{"); ` +
					'await tools.pi__subagents__tools__spawn(JSON.parse(next.slice(from, next.indexOf("}. If it stopped") + 1))); ' +
					`${EDIT}; return 1`,
			),
			"Delegated.",
			script(`return await ${T}finish({ proof: "looked at made.txt" })`),
			"Reviewed.",
		],
		true,
		[
			script(
				`${EDIT}; const { plan } = await ${T}read({}); return await ${T}done({ step: plan.steps[0].id, proof: "made" })`,
			),
			"All steps done.",
		],
	);
	assert.ok((await answered(session, "Delegated.")).includes("A subagent changes the files of this plan"));
	const plan = await planWhen(session, "the review", ({ phase }) => phase === "complete");
	assert.deepEqual([plan.steps[0]?.proof, plan.outcome], ["made", "looked at made.txt"]);
	assert.ok(existsSync(join(folder, "made.txt")));
});

it("sends a goal on again once a person turned plan mode off", async () => {
	const session = await working(
		[
			script(`await ${T}goal({ task: "ship it" }); return await ${WRITE}`),
			"Planned.",
			"Half done.",
			"All proven.\nGOAL_COMPLETE",
		],
		false,
	);
	await answered(session, "Planned.");
	await as(async (ctx) => {
		await (await steering(session, ctx)).setMode({ on: false }, ctx);
		const feed = withTicks(await mainOf(session, ctx), "send")!;
		await feed.submit({ parts: ["Without a plan."], whenBusy: "steer", requestId: uuidv7() }, ctx);
	});
	assert.ok((await answered(session, "All proven.")).includes("[goal audit 1/20]"));
});
