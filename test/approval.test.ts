// The whole flow on a real server and session worker: with auto off a plan waits, its edits held back; a person sends a
// note, the server restarts, the person approves, and the agent runs the plan and changes the file.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type AnyKind,
	ChordError,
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
import { AgentConversation, AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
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
import { Untold } from "../src/untold.ts";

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

/** Sends to the session's agent go through `by`, which gets the real send. */
function sendsThrough(by: (send: () => Promise<unknown>) => Promise<unknown>): void {
	const host = t.host as { root: (act: (ctx: Ctx<PiRoamPrincipal>) => unknown, ...rest: unknown[]) => unknown };
	const run = host.root.bind(host);
	host.root = (act, ...rest) =>
		run(
			(ctx) => {
				const get = ctx.get.bind(ctx) as (...args: unknown[]) => Promise<unknown>;
				const instead = async (contract: { name?: string }, ...args: unknown[]) => {
					const got = await get(contract, ...args);
					if (contract.name !== SessionControl.name) return got;
					const control = got as { send: (...args: unknown[]) => Promise<unknown> };
					return { send: (...args: unknown[]) => by(() => control.send(...args)) };
				};
				return act(Object.assign(ctx, { get: instead }));
			},
			...rest,
		);
}

const APPROVED = "Approved: G (1 step).";

it("keeps an approval the agent heard when the person leaves before the answer", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], false);
	await answered(session, "Planned.");
	const [told, left] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	sendsThrough(async (send) => {
		await send();
		told.resolve();
		await left.promise;
	});
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		const caller = withCancel(ctx);
		const approving = steer.approve({ rev: 1 }, caller.context).catch(() => {});
		await told.promise;
		caller.cancel(new Error("left"));
		await approving;
		// Their leaving reaches the server first, then the answer.
		await new Promise((done) => setTimeout(done, 200));
		left.resolve();
		await new Promise((done) => setTimeout(done, 200));
	});
	assert.equal((await answered(session, "Heard.")).split(APPROVED).length, 2);
	assert.equal((await planWhen(session, "the plan", () => true)).phase, "execute");
});

it("keeps an approval whose answer was lost with the worker's link, and tells it once", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard.", "Twice."], false);
	await answered(session, "Planned.");
	let sends = 0;
	sendsThrough(async (send) => {
		await send();
		if (++sends === 1) throw new ChordError({ code: "unavailable", reason: "busy", message: "The link dropped" });
	});
	await as(async (ctx) => (await steering(session, ctx)).approve({ rev: 1 }, ctx));
	assert.equal((await answered(session, "Heard.")).split(APPROVED).length, 2);
	assert.deepEqual([(await planWhen(session, "the plan", () => true)).phase, sends], ["execute", 2]);
});

for (const point of ["before", "after"] as const)
	it(`tells the agent once of an approval that a restart cut off right ${point} the send`, async () => {
		const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard.", "Twice."], false);
		await answered(session, "Planned.");
		const reached = Promise.withResolvers<void>();
		sendsThrough(async (send) => {
			if (point === "after") await send();
			reached.resolve();
			await new Promise(() => {});
		});
		const approving = as(async (ctx) => (await steering(session, ctx)).approve({ rev: 1 }, ctx)).catch(() => {});
		await reached.promise;
		t = await t.restart(context);
		await approving;
		assert.equal((await answered(session, "Heard.")).split(APPROVED).length, 2);
		t = await t.restart(context);
		await new Promise((done) => setTimeout(done, 2_000));
		assert.equal((await answered(session, "Heard.")).split(APPROVED).length, 2);
		assert.equal((await planWhen(session, "the plan", () => true)).phase, "execute");
	});

const heard = (session: SessionId) =>
	as(async (ctx) => {
		const { view } = withTicks(await mainOf(session, ctx), "read")!;
		return (
			JSON.stringify(await until(view, (now) => now !== null, within("the conversation", ctx))).split(APPROVED)
				.length - 1
		);
	});
/** The server stops as soon as one of `presses` calls a session or the approvals left untold; then it starts again. */
async function cutOff(presses: () => Promise<unknown>[]): Promise<void> {
	const reached = Promise.withResolvers<void>();
	(t.host as { root: unknown }).root = () => {
		reached.resolve();
		return new Promise(() => {});
	};
	const pressed = Promise.all(presses().map((press) => press.catch(() => {})));
	await Promise.race([reached.promise, pressed]);
	await new Promise((done) => setTimeout(done, 300));
	t = await t.restart(context);
	await new Promise((done) => setTimeout(done, 2_000));
}
const approve = (session: SessionId) => as(async (ctx) => (await steering(session, ctx)).approve({ rev: 1 }, ctx));

it("tells an approval once when two presses of it are cut off", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard.", "Twice."], false);
	await answered(session, "Planned.");
	await cutOff(() => [approve(session), approve(session)]);
	assert.equal(await heard(session), 1);
});

it("tells no approval again when a later press of it is cut off", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard.", "Twice."], false);
	await answered(session, "Planned.");
	await approve(session);
	await answered(session, "Heard.");
	await cutOff(() => [approve(session)]);
	assert.equal(await heard(session), 1);
});

it("tells no approval of a plan that ran by itself, when a press that was refused is cut off", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], true);
	await answered(session, "Planned.");
	await cutOff(() => [approve(session)]);
	assert.equal(await heard(session), 0);
});

it("tells no approval left of a plan that waits, changed, or has a step done", async () => {
	const TWO = `${T}write({ goal: "G", steps: [{ id: "a", task: "One" }, { id: "b", task: "Two" }] })`;
	const waits = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], false);
	await answered(waits, "Planned.");
	const ran = [
		`await ${WRITE}; return await ${WRITE}`,
		`await ${TWO}; return await ${T}done({ step: "a", proof: "seen" })`,
	];
	const sessions = [waits];
	for (const code of ran) {
		const session = await working([script(code), "Planned.", "Heard."], true);
		await answered(session, "Planned.");
		sessions.push(session);
	}
	await t.host.root(async (ctx) => {
		for (const workspace of sessions) {
			const plan = await as((own) => thingIn(PlanKind, workspace, own));
			const approval = { plan, workspace, rev: 1, person: owner.person, name: owner.name };
			await (await ctx.get(Untold, {})).put({ id: uuidv7(), approval, notes: {} }, ctx);
		}
	}, context);
	await cutOff(() => []);
	assert.deepEqual(await Promise.all(sessions.map(heard)), [0, 0, 0]);
	const left = await t.host.root(async (ctx) => (await ctx.get(Untold, {})).approvals.value, context);
	assert.deepEqual(left, {});
});

const NOTE = "Keep the cache";
const LATER = "And the log";
const noteOf = async (session: SessionId) => (await planWhen(session, "the plan", () => true)).steps[0]?.note;
const writeNote = (session: SessionId, text: string) =>
	as(async (ctx) => (await steering(session, ctx)).note({ step: "a", text }, ctx));

it("sends notes not sent yet with the approval, and clears them once the agent heard them", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], false);
	await answered(session, "Planned.");
	await writeNote(session, NOTE);
	let ended = true;
	sendsThrough(async (send) => {
		if (ended) throw new Error("The session's work ended");
		await send();
	});
	await assert.rejects(approve(session));
	assert.equal(await noteOf(session), NOTE);
	ended = false;
	await approve(session);
	assert.equal((await answered(session, "Heard.")).split(NOTE).length, 2);
	assert.equal(await noteOf(session), undefined);
});

for (const point of ["before", "after"] as const)
	it(`loses no note when a restart cuts an approval off right ${point} the send`, async () => {
		const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard.", "Twice."], false);
		await answered(session, "Planned.");
		await writeNote(session, NOTE);
		const reached = Promise.withResolvers<void>();
		sendsThrough(async (send) => {
			if (point === "after") await send();
			reached.resolve();
			return new Promise(() => {});
		});
		const pressed = approve(session).catch(() => {});
		await reached.promise;
		// Written once the message was made: it is in none, so it must stay.
		await writeNote(session, LATER);
		t = await t.restart(context);
		await pressed;
		const said = await answered(session, "Heard.");
		await new Promise((done) => setTimeout(done, 1_000));
		assert.deepEqual([said.split(NOTE).length, said.includes(LATER)], [2, false]);
		assert.equal(await noteOf(session), LATER);
		assert.equal(await heard(session), 1);
	});

it("clears the notes of an approval told after a restart", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], false);
	await answered(session, "Planned.");
	await writeNote(session, NOTE);
	await cutOff(() => [approve(session)]);
	assert.equal((await answered(session, "Heard.")).split(NOTE).length, 2);
	await planWhen(session, "the note gone", ({ steps }) => steps[0]?.note === undefined);
});

it("takes back an approval that could not be sent, with plan mode as it was, and tells the next one", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Heard."], false);
	await answered(session, "Planned.");
	let ended = true;
	sendsThrough(async (send) => {
		if (ended) throw new Error("The session's work ended");
		await send();
	});
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		await steer.setMode({ on: false }, ctx);
		await assert.rejects(steer.approve({ rev: 1 }, ctx));
		const { on, phase, steps } = steer.plan.value;
		assert.deepEqual([on, phase, steps[0]?.status], [false, "plan", "pending"]);
		ended = false;
		await steer.approve({ rev: 1 }, ctx);
	});
	assert.ok((await answered(session, "Heard.")).includes(APPROVED));
});

it("sends notes once when the person leaves before the answer and sends again on coming back", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Noted.", "Twice."], false);
	await answered(session, "Planned.");
	const [told, left] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	let sends = 0;
	sendsThrough(async (send) => {
		sends++;
		await send();
		told.resolve();
		await left.promise;
	});
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		await steer.note({ step: "a", text: "Keep it small" }, ctx);
		const caller = withCancel(ctx);
		const sending = steer.sendNotes({ rev: 1 }, caller.context).catch(() => {});
		await told.promise;
		caller.cancel(new Error("left"));
		await sending;
		const again = steer.sendNotes({ rev: 1 }, ctx);
		// Time for the second to reach the server while the first is on its way.
		await new Promise((done) => setTimeout(done, 200));
		left.resolve();
		await again;
	});
	await planWhen(session, "the note gone", ({ steps }) => steps[0]?.note === undefined);
	assert.equal(sends, 1);
});

it("clears the notes the agent heard though the person left before the answer", async () => {
	const session = await working([script(`return await ${WRITE}`), "Planned.", "Noted."], false);
	await answered(session, "Planned.");
	const [told, left] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	sendsThrough(async (send) => {
		await send();
		told.resolve();
		await left.promise;
	});
	await as(async (ctx) => {
		const steer = await steering(session, ctx);
		await steer.note({ step: "a", text: "Keep it small" }, ctx);
		const caller = withCancel(ctx);
		const sending = steer.sendNotes({ rev: 1 }, caller.context).catch(() => {});
		await told.promise;
		caller.cancel(new Error("left"));
		await sending;
		await new Promise((done) => setTimeout(done, 200));
		left.resolve();
	});
	await planWhen(session, "the note gone", ({ steps }) => steps[0]?.note === undefined);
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

/** The last version that keeps neither who was started under which plan nor the Stops a goal had. */
const BEFORE_DOCS = "7d4e72e";
const known = spawnSync("git", ["-C", ROOT, "cat-file", "-e", `${BEFORE_DOCS}^{commit}`]).status === 0;

it(
	"leaves a session that an older version opens, with its plan and goal, starting nothing",
	{ skip: !known },
	async () => {
		const old = join(folder, "old");
		mkdirSync(old);
		const files = execFileSync("git", ["-C", ROOT, "archive", BEFORE_DOCS], { maxBuffer: 2 ** 28 });
		execFileSync("tar", ["-x", "-C", old], { input: files });
		symlinkSync(join(ROOT, "node_modules"), join(old, "node_modules"));
		const session = await working(
			[
				script(
					`await ${T}goal({ task: "ship it" }); const { next } = await ${WRITE}; const from = next.indexOf("{"); ` +
						'await tools.pi__subagents__tools__spawn(JSON.parse(next.slice(from, next.indexOf("}. If it stopped") + 1)));',
				),
				"Delegated.\nGOAL_BLOCKED",
				"Heard.\nGOAL_BLOCKED",
				"Still here.\nGOAL_BLOCKED",
			],
			true,
			[script('await tools.bash({ command: "sleep 2" })'), "Gave up."],
		);
		await answered(session, "Heard.");
		const before = await planWhen(session, "the plan", () => true);
		assert.deepEqual([before.phase, before.until?.task], ["execute", "ship it"]);
		const entries = () =>
			as(async (ctx) => {
				const read = withTicks(await mainOf(session, ctx), "read")!;
				return (await read.entries({ limit: 100, order: "descending" }, ctx)).items.length;
			});
		const had = await entries();
		const { dataDir } = t;
		await t.stop(context);
		t = await testServer({ plugins: [old, TEST_MODEL_PROVIDER], dataDir }, context);
		assert.deepEqual(await planWhen(session, "the plan", () => true), before);
		assert.equal(await entries(), had);
		await new Promise((done) => setTimeout(done, 2_000));
		assert.equal(await entries(), had);
		await as(async (ctx) => {
			const feed = withTicks(await mainOf(session, ctx), "send")!;
			await feed.submit({ parts: ["There?"], whenBusy: "steer", requestId: uuidv7() }, ctx);
		});
		await answered(session, "Still here.");
		assert.deepEqual(await planWhen(session, "the plan", () => true), before);
		assert.deepEqual(t.errors, []);
	},
);

it("lets only the subagent that runs a plan mark its steps done", async () => {
	const session = await working(
		[
			script(
				`await ${WRITE}; return await ${T}done({ step: "a", proof: "mine" }).then(() => "marked", (error) => "refused: " + error.message)`,
			),
			"Tried.",
		],
		true,
		["Unused."],
	);
	assert.match(await answered(session, "Tried."), /refused: [^"]*subagent/);
	const { phase, steps } = await planWhen(session, "the plan", () => true);
	assert.deepEqual([phase, steps[0]?.status], ["execute", "running"]);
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
