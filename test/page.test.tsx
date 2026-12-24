import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type PageStandIns, pageStandIns, standIn, standInValue } from "@earendil-works/pi-roam/v1/testing/page";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import type { TextItem } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import type { ReactNode } from "react";
import { PlanKind, SettingsKind } from "../contract.ts";
import { CommandSource } from "../src/commands.tsx";
import { completeStep, NO_PLAN, noteStep, type Plan, writePlan } from "../src/plan.ts";
import { PLAN_READ, PlanScreen } from "../src/plan-view.tsx";
import { SETTINGS_READ, SettingsPart } from "../src/settings.tsx";
import web from "../web.tsx";

const pi = ids.workspace("pi");
const thing = ids.thing("p1", PlanKind);
const settings = ids.thing("s1", SettingsKind);
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };
const WAITING = writePlan(NO_PLAN, {
	goal: "Faster start",
	steps: [
		{ id: "measure", task: "Measure the start", files: ["src/start.ts"], verify: ["npm run bench"] },
		{ id: "cut", task: "Cut it by half", replanIf: ["the disk is the limit"] },
	],
	auto: false,
	executor: null,
});

let page: PageStandIns | undefined;
afterEach(() => page?.close(context));

async function opened(node: ReactNode, ticks: string[], first: Plan = WAITING) {
	const plan = standInValue<Plan>(first);
	const none = async () => first;
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers", "prompt"],
			facets: [{ name: "beowulf.orchestrator", facet: web }],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [
					{ thing, kind: PlanKind.name, name: "Plan", ticks },
					{ thing: settings, kind: SettingsKind.name, name: "Orchestrator", ticks: ["read", "edit"] },
				],
			},
			serve: [
				standIn(PlanKind, ({ self, answer }) => ({
					plan: () => plan.watch(self),
					write: none,
					done: none,
					replan: none,
					finish: none,
					setGoal: none,
					setMode: (args, ctx) => answer("setMode", args, ctx),
					note: async ({ step, text }) => {
						plan.set(noteStep(plan.value, step, text));
						return null;
					},
					sendNotes: (args, ctx) => answer("sendNotes", args, ctx),
					approve: (args, ctx) => answer("approve", args, ctx),
					stopGoal: (args, ctx) => answer("stopGoal", args, ctx),
				})),
				standIn(SettingsKind, ({ self, answer }) => ({
					settings: () => standInValue({ auto: true, executor: null }).watch(self),
					set: (args, ctx) => answer("set", args, ctx),
				})),
			],
			answers: () => null,
		},
		context,
	);
	page.render(node);
	return { page, plan };
}

function Shown() {
	const hold = useThing(PlanKind, pi, thing, PLAN_READ);
	return hold.kind === "ready" ? <PlanScreen held={hold.held} route={NO_ROUTE} thing={thing} workspace={pi} /> : null;
}

function ShownSettings() {
	const hold = useThing(SettingsKind, pi, settings, SETTINGS_READ);
	return hold.kind === "ready" ? (
		<SettingsPart held={hold.held} kept={null} readOnly={false} route={NO_ROUTE} thing={settings} workspace={pi} />
	) : null;
}

const calls = (on: PageStandIns) => on.log.calls.map(({ method, args }) => [method, args]);

it("shows the steps live, keeps a note, sends the notes and approves the plan shown", async () => {
	const { page: on, plan } = await opened(<Shown />, ["read", "steer"]);
	await on.screen.findByText("Waiting for approval · 0 of 2 done");
	on.screen.getByText("Check: npm run bench");
	on.screen.getByText("Replan if: the disk is the limit");
	assert.equal(on.screen.queryByRole("button", { name: "Send notes" }), null);

	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	await on.user.type(on.screen.getByRole("textbox", { name: "Note on measure" }), "Cold start too");
	await on.user.click(on.screen.getByRole("button", { name: "Save" }));
	await on.screen.findByText("Your note: Cold start too");
	await on.user.click(await on.screen.findByRole("button", { name: "Send notes" }));
	await waitFor(() => assert.deepEqual(calls(on).at(-1), ["sendNotes", { rev: 1 }]));
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await waitFor(() => assert.deepEqual(calls(on).at(-1), ["approve", { rev: 1 }]));

	const running = writePlan(WAITING, { goal: "Faster start", steps: WAITING.steps, auto: true, executor: null });
	plan.set(completeStep(running, "measure", "bench: 820 ms"));
	await on.screen.findByText("Running · 1 of 2 done");
	on.screen.getByText("Proof: bench: 820 ms");
	assert.equal(on.screen.queryByRole("button", { name: "Approve and run" }), null);
	assert.deepEqual(on.errors, []);
});

it("gives a reader the plan without controls", async () => {
	const { page: on } = await opened(<Shown />, ["read"]);
	await on.screen.findByText("Faster start");
	assert.equal(on.screen.queryAllByRole("button").length, 0);
});

it("turns auto off in Settings", async () => {
	const { page: on } = await opened(<ShownSettings />, ["read"]);
	await on.user.click(await on.screen.findByRole("switch", { name: /Run plans without approval/ }));
	await waitFor(() => assert.deepEqual(calls(on).at(-1), ["set", { auto: false }]));
});

it("offers the commands that match", async () => {
	let items: readonly TextItem[] = [];
	const report = (found: { readonly items: readonly TextItem[] }) => {
		items = found.items;
	};
	const props = { where: {} as never, scope: {} as never, report };
	await opened(<CommandSource {...props} query="g" />, ["read"]);
	await waitFor(() =>
		assert.deepEqual(
			items.map(({ key }) => key),
			["goal", "grill-me"],
		),
	);
});
