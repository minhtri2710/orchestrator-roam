// The setting's level, on a real session worker with a stand-in for Utils beside it: unset, set, changed, without Utils.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, type IdOf, until, withTicks } from "@earendil-works/pi-roam/v1";
import { OneThing, Things } from "@earendil-works/pi-roam/v1/server";
import { within } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { type Settings, SettingsKind } from "../contract.ts";
import type { Plan } from "../src/plan.ts";
import { FAULTS, type LevelsSession, levelsSession } from "./levels-session.ts";

const T = "tools.beowulf__orchestrator__plan__";
const WRITE = `await ${T}write({ goal: "G", steps: [{ id: "a", task: "First" }] })`;

const runsPlans = ({ server }: LevelsSession, executor: Settings["executor"]) =>
	server.host.root(async (ctx) => {
		const { thing } = await ctx.get(OneThing, { kind: SettingsKind.name });
		const id = (await until(thing, (now) => now !== "", within("the settings", ctx))) as IdOf<typeof SettingsKind>;
		const workspace = await (await ctx.get(Things, {})).pi({}, ctx);
		const settings = await ctx.get(SettingsKind.contract, { workspace, thing: id });
		await withTicks(settings, "edit")!.set({ executor }, ctx);
	}, context);

/** Runs `code` as the agent's script and gives its value. */
async function script<R>({ h }: LevelsSession, code: string): Promise<R> {
	h.respond([
		fauxAssistantMessage([fauxToolCall("codemode", { code: `return { value: ${code} };` })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("ok"),
	]);
	await h.ask("go", context);
	const { text, isError } = h.results().at(-1)!;
	assert.equal(isError, false, text);
	return JSON.parse(text.slice(text.indexOf("{"))).value;
}
const executor = async (session: LevelsSession) => {
	const { plan } = await script<{ plan: Plan }>(session, `await ${T}read({})`);
	return plan.executor && [plan.executor.model, plan.executor.thinking];
};

it("runs a plan on the level's model as it is when the plan is written", async () => {
	const session = await levelsSession("with Utils");
	try {
		await runsPlans(session, { level: "hard" });
		const own = await script<{ next: string }>(session, WRITE);
		assert.match(own.next, /Do step "a" yourself/, "the level has no model");
		assert.equal(await executor(session), null);

		await session.levels({ hard: "faux-thinking" });
		const { next } = await script<{ next: string }>(session, WRITE);
		assert.match(next, /pi__subagents__tools__spawn.*"model":"faux-thinking"/);
		await session.levels({ hard: "faux-1" });
		assert.deepEqual(await executor(session), ["faux-thinking", "off"], "a plan keeps its model");
		await script(session, WRITE);
		assert.deepEqual(await executor(session), ["faux-1", "off"]);
		assert.deepEqual(session.h.errors, []);
	} finally {
		await session.close();
	}
});

it("runs a plan by the session's agent when Utils breaks, and says so", async () => {
	const session = await levelsSession("with Utils");
	try {
		await runsPlans(session, { level: "hard" });
		for (const fault of FAULTS) {
			await session.levels({ hard: fault });
			const at = Date.now();
			const { next } = await script<{ next: string }>(session, WRITE);
			assert.ok(Date.now() - at < 5_000, fault);
			assert.match(next, /Level hard gave no model.*Do step "a" yourself/, fault);
			assert.equal(await executor(session), null);
		}
		await session.levels({ hard: "faux-thinking" });
		assert.doesNotMatch((await script<{ next: string }>(session, WRITE)).next, /gave no model/);
	} finally {
		await session.close();
	}
});

it("runs a plan by the session's agent without Utils", async () => {
	const session = await levelsSession("without Utils");
	try {
		await runsPlans(session, { level: "hard" });
		assert.match((await script<{ next: string }>(session, WRITE)).next, /Do step "a" yourself/);
		assert.equal(await executor(session), null);
		assert.deepEqual(session.h.errors, []);
	} finally {
		await session.close();
	}
});
