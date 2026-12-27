// The tools, the sections and goal mode with an agent on the fake model.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type IdOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";
import { stopConversation } from "@earendil-works/pi-roam/v1/worker/sessions";
import { SettingsKind } from "../contract.ts";
import { GOAL_MAX_ROUNDS, type Plan } from "../src/plan.ts";
import { EXECUTOR_TASK } from "../src/prompts.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const T = "tools.beowulf__orchestrator__plan__";
const STEPS = '[{ id: "a", task: "First", verify: ["npm test"] }, { id: "b", task: "Second" }]';
const WRITE = `await ${T}write({ goal: "G", steps: ${STEPS} })`;

let server: TestServer;
let h: TestHarness;
beforeEach(async () => {
	server = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(server, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	await h?.close(context);
	await server?.close(context);
});

const call = (code: string) => fauxAssistantMessage([fauxToolCall("codemode", { code })], { stopReason: "toolUse" });

/** Runs `code` as the agent's script and gives its value. */
async function script<R>(code: string): Promise<R> {
	h.respond([call(`return { value: ${code} };`), fauxAssistantMessage("ok")]);
	await h.ask("go", context);
	const { text, isError } = h.results().at(-1)!;
	assert.equal(isError, false, text);
	return JSON.parse(text.slice(text.indexOf("{"))).value;
}
const read = async () => (await script<{ plan: Plan | null }>(`await ${T}read({})`)).plan;

it("runs a plan at once by default, step by step with proof, across a worker restart", async () => {
	assert.equal(await read(), null);
	const written = await script<{ phase: string; next: string }>(WRITE);
	assert.equal(written.phase, "execute");
	assert.match(written.next, /Do step "a" yourself/);
	assert.match(h.sections().get("plan_mode") ?? "", /Do step "a"/);
	await script(`await ${T}done({ step: "a", proof: "npm test: exit 0" })`);
	await h.restart(context);
	const plan = (await read())!;
	assert.deepEqual(
		plan.steps.map(({ status, proof }) => [status, proof]),
		[
			["done", "npm test: exit 0"],
			["running", undefined],
		],
	);
	assert.equal((await script<{ phase: string }>(`await ${T}done({ step: "b", proof: "seen" })`)).phase, "complete");
	assert.equal((await read())!.on, false);
	assert.deepEqual(h.errors, []);
});

it("sends a goal on until it is marked complete", async () => {
	const seen: string[] = [];
	const say =
		(text: string) =>
		({ messages }: { messages: readonly unknown[] }) => {
			seen.push(JSON.stringify(messages.at(-1)));
			return fauxAssistantMessage(text);
		};
	h.respond([
		call(`return await ${T}goal({ task: "ship it" })`),
		say("Half done."),
		say("Still going."),
		say("All proven.\nGOAL_COMPLETE"),
		say("never asked"),
	] as never);
	await h.ask("/goal ship it", context);
	assert.equal(seen.length, 3);
	assert.match(seen[1]!, /\[goal audit 1\/20\].*ship it/);
	assert.match(seen[2]!, /\[goal audit 2\/20\]/);
	assert.equal((await read())!.until, null);
});

it("waits for a working subagent instead of auditing, and goes on with its report", async () => {
	await h.close(context);
	h = await testHarness(server, { plugins: [ROOT, builtInPlugin("subagents")], settings: "agent thing" }, context);
	const release = Promise.withResolvers<void>();
	const seen: string[] = [];
	const main = [
		call(
			`await ${T}goal({ task: "ship it" }); return await tools.pi__subagents__tools__spawn({ name: "ann", task: "ANN_TASK" })`,
		),
		fauxAssistantMessage("Ann works on it."),
		fauxAssistantMessage("Ann is done, I am not."),
		fauxAssistantMessage("All proven.\nGOAL_COMPLETE"),
	];
	h.respond(
		Array.from({ length: 8 }, () => async ({ messages }: { messages: readonly { role: string }[] }) => {
			if (JSON.stringify(messages.find(({ role }) => role === "user")).includes("ANN_TASK")) {
				await release.promise;
				return fauxAssistantMessage("Ann's report");
			}
			seen.push(JSON.stringify(messages.at(-1)));
			return main.shift() ?? fauxAssistantMessage("never asked");
		}) as never,
	);
	await h.ask("/goal ship it", context);
	assert.equal(seen.length, 2);
	release.resolve();
	for (let i = 0; i < 100 && main.length > 0; i++) await new Promise((done) => setTimeout(done, 100));
	assert.equal(seen.length, 4);
	assert.match(seen[2]!, /Ann's report/);
	assert.match(seen[3]!, /\[goal audit 1\/20\]/);
});

it("waits on GOAL_BLOCKED, and stops after the last audit", async () => {
	h.respond([call(`return await ${T}goal({ task: "ship it" })`), fauxAssistantMessage("Need a key.\nGOAL_BLOCKED")]);
	await h.ask("/goal ship it", context);
	let asked = 0;
	h.respond(
		Array.from({ length: GOAL_MAX_ROUNDS + 5 }, () => () => {
			asked++;
			return fauxAssistantMessage("Not yet.");
		}),
	);
	await h.ask("Here is the key", context);
	assert.equal(asked, GOAL_MAX_ROUNDS + 1);
	assert.equal((await read())!.until, null);
});

it("ends the goal when a person stops the run", async () => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	h.respond([
		call(`return await ${T}goal({ task: "ship it" })`),
		async () => {
			started.resolve();
			await release.promise;
			return fauxAssistantMessage("Not yet.");
		},
	]);
	const asked = h.ask("/goal ship it", context);
	await started.promise;
	const { durable } = await h.harness(context);
	const stopped = (await durable.conversation(ROOT_CONVERSATION_ID, context))!.abort(context);
	release.resolve();
	await stopped;
	await asked;
	assert.equal((await read())!.until, null);
});

it("keeps the goal ended when the worker closes right after a person's Stop", async () => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	h.respond([
		call(`return await ${T}goal({ task: "ship it" })`),
		async () => {
			started.resolve();
			await release.promise;
			return fauxAssistantMessage("Not yet.");
		},
	]);
	const asked = h.ask("/goal ship it", context).catch(() => {});
	await started.promise;
	const stopping = stopConversation(await h.harness(context), conversationKey(ROOT_CONVERSATION_ID), context);
	release.resolve();
	await stopping.catch(() => {});
	await h.restart(context);
	await asked;
	const seen: string[] = [];
	h.respond(
		Array.from({ length: 5 }, () => ({ messages }: { messages: readonly unknown[] }) => {
			seen.push(JSON.stringify(messages.at(-1)));
			return fauxAssistantMessage("An answer.");
		}) as never,
	);
	await h.ask("Another thing", context);
	assert.deepEqual(
		seen.filter((text) => text.includes("goal audit")),
		[],
	);
	assert.equal(h.sections().has("goal_mode"), false);
	assert.equal((await read())!.until, null);

	// A goal set after the Stop is a new one.
	let audits = 0;
	h.respond([
		call(`return await ${T}goal({ task: "ship more" })`),
		fauxAssistantMessage("Not yet."),
		() => {
			audits++;
			return fauxAssistantMessage("GOAL_COMPLETE");
		},
	] as never);
	await h.ask("/goal ship more", context);
	assert.equal(audits, 1);
});

it("reads the goal's mark also when it is a text block of its own", async () => {
	const blocks = ["All proven.", "GOAL_COMPLETE"].map((text) => ({ type: "text" as const, text }));
	let audited = false;
	h.respond([
		call(`return await ${T}goal({ task: "ship it" })`),
		fauxAssistantMessage(blocks),
		() => {
			audited = true;
			return fauxAssistantMessage("Audited.\nGOAL_COMPLETE");
		},
	] as never);
	await h.ask("/goal ship it", context);
	assert.equal(audited, false);
});

for (const name of ["plan-1", "runner"])
	it(`takes no step from the subagent of an earlier plan, called ${name}`, async () => {
		await h.close(context);
		h = await testHarness(server, { plugins: [ROOT, builtInPlugin("subagents")], settings: "agent thing" }, context);
		const release = Promise.withResolvers<void>();
		const main = [
			call(`${WRITE}; return await tools.pi__subagents__tools__spawn({ name: "${name}", task: "OLD_TASK" })`),
			call(`return ${WRITE}`),
			fauxAssistantMessage("Written anew."),
		];
		const old = [
			call(
				`const no = (error) => String(error); return [await ${T}done({ step: "a", proof: "old" }).catch(no), await ${T}replan({ reason: "old" }).catch(no)]`,
			),
			fauxAssistantMessage("Old report"),
		];
		let reported = false;
		h.respond(
			Array.from({ length: 8 }, () => async ({ messages }: { messages: readonly { role: string }[] }) => {
				if (JSON.stringify(messages.find(({ role }) => role === "user")).includes("OLD_TASK")) {
					await release.promise;
					return old.shift();
				}
				reported ||= JSON.stringify(messages).includes("Old report");
				return main.shift() ?? fauxAssistantMessage("Heard.");
			}) as never,
		);
		await h.ask("go", context);
		release.resolve();
		for (let i = 0; i < 100 && !reported; i++) await new Promise((done) => setTimeout(done, 100));
		assert.ok(reported);
		h.respond([]);
		const plan = (await read())!;
		assert.deepEqual([plan.rev, plan.phase, plan.steps[0]?.status], [2, "execute", "running"]);
	});

it("makes one plan for a goal and a plan written at once", async () => {
	await script(`await Promise.all([${T}goal({ task: "ship it" }), ${T}write({ goal: "G", steps: ${STEPS} })])`);
	const plan = (await read())!;
	assert.deepEqual([plan.until?.task, plan.steps.length], ["ship it", 2]);
});

it("leaves plan mode off when the first plan is refused", async () => {
	const twice = '[{ id: "a", task: "First" }, { id: "a", task: "Again" }]';
	await script(`await ${T}write({ goal: "G", steps: ${twice} }).catch(() => 0)`);
	assert.equal((await read())?.on ?? false, false);
});

const DONE = ["a", "b"].map((step) => `await ${T}done({ step: "${step}", proof: "seen" });`).join(" ");
for (const [state, finish] of [
	["runs", ""],
	["is complete", DONE],
] as const)
	it(`lets the subagent of a replaced plan change no file while the new one ${state}, and holds no other back`, async () => {
		const folder = await mkdtemp(join(tmpdir(), "orchestrator-session-"));
		try {
			await h.close(context);
			const machine = await server.host.root(async (ctx) => {
				const { thing } = await ctx.get(OneThing, { kind: ThisDevice.name });
				return (await until(thing, (id) => id !== "", within("This device", ctx))) as MachineId;
			}, context);
			const plugins = [ROOT, ...["subagents", "environments", "tools"].map(builtInPlugin)];
			const location = { machine, folder: ids.folder(folder) };
			h = await testHarness(server, { plugins, settings: "agent thing", location }, context);
			const release = Promise.withResolvers<void>();
			// The first three start under the first plan; the runner is given it to carry out, the guide is not.
			const names = ["plan-1", "runner", "guide", "plan-2", "helper", "plan-9"];
			const said = new Map<string, string>();
			const spawn = (name: string) =>
				`await tools.pi__subagents__tools__spawn(${JSON.stringify({ name, task: `${name === "runner" ? EXECUTOR_TASK : ""} TASK ${name}.` })});`;
			const main = [
				call(
					`${WRITE}; ${names.slice(0, 3).map(spawn).join("")} ${WRITE}; ${names.slice(3).map(spawn).join("")} ${finish}`,
				),
			];
			h.respond(
				Array.from({ length: 30 }, () => async ({ messages }: { messages: readonly { role: string }[] }) => {
					const name = /TASK ([\w-]+)\./.exec(JSON.stringify(messages.find(({ role }) => role === "user")))?.[1];
					if (name === undefined) return main.shift() ?? fauxAssistantMessage("Heard.");
					const last = messages.at(-1)!;
					if (last.role === "toolResult") {
						said.set(name, JSON.stringify(last));
						return fauxAssistantMessage("Reported.");
					}
					await release.promise;
					return call(`return await tools.write({ path: "${name}.txt", content: "x" })`);
				}) as never,
			);
			await h.ask("go", context);
			release.resolve();
			for (let i = 0; i < 100 && said.size < names.length; i++) await new Promise((done) => setTimeout(done, 50));
			for (const name of names.slice(0, 2))
				assert.match(said.get(name) ?? "", /new plan replaced .*stop, and report/);
			assert.deepEqual((await readdir(folder)).sort(), ["guide.txt", "helper.txt", "plan-2.txt", "plan-9.txt"]);
		} finally {
			await rm(folder, { recursive: true, force: true });
		}
	});

it("sends a goal on when no subagent works on the plan it runs", async () => {
	const executor = { provider: "p", model: "m", thinking: "off" };
	await server.host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: SettingsKind.name });
		const id = (await until(thing, (now) => now !== "", within("the settings", ctx))) as IdOf<typeof SettingsKind>;
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		const settings = await ctx.get(SettingsKind.contract, { workspace, thing: id });
		await withTicks(settings, "edit")!.set({ executor: executor as never }, ctx);
	}, context);
	let audit = "";
	h.respond([
		call(`await ${T}goal({ task: "ship it" }); return ${WRITE}`),
		fauxAssistantMessage("I forgot to start it."),
		({ messages }: { messages: readonly unknown[] }) => {
			audit = JSON.stringify(messages.at(-1));
			return fauxAssistantMessage("GOAL_BLOCKED");
		},
	] as never);
	await h.ask("/goal ship it", context);
	assert.match(audit, /\[goal audit 1\/20\]/);
});
