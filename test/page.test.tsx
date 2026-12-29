// The plan, the settings and the commands on a page of a real server, the plan in a session whose agent wrote it.
// roam-test: plugins node_modules/@earendil-works/pi-roam/src/api/v1/testing/faux-model-provider
import assert from "node:assert/strict";
import { it } from "node:test";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { useThing } from "@earendil-works/pi-roam/v1/web";
import type { TextItem } from "@earendil-works/pi-roam/v1/web/transcript";
import { waitFor } from "@testing-library/dom";
import { useState } from "react";
import { type PlanId, PlanKind, SettingsKind } from "../contract.ts";
import { CommandSource } from "../src/commands.tsx";
import type { StepInput } from "../src/plan.ts";
import { PLAN_READ, PlanScreen } from "../src/plan-view.tsx";
import { SETTINGS_READ, SettingsPart } from "../src/settings.tsx";
import { agent, done, talkedIn, written } from "./page.node.ts";

const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };
const BUILT_INS = ["things", "transcript", "mentions", "preferences", "providers", "prompt"];
const STEPS = [
	{ id: "measure", task: "Measure the start", files: ["src/start.ts"], verify: ["npm run bench"] },
	{ id: "cut", task: "Cut it by half", replanIf: ["the disk is the limit"] },
];

/** The page of a plan that waits for approval. */
async function opened(as: "editor" | "viewer", steps: StepInput[] = STEPS, language = "en") {
	const page = await componentPage({
		...(language === "en" ? {} : { expectErrors: "texts of Pi without this language" }),
		...{ as, builtIns: BUILT_INS, language },
	});
	const session = await talkedIn(page.team);
	const by = { kind: "plugin", plugin: ids.plugin("beowulf.orchestrator") } as const;
	const made = { kind: PlanKind.name, workspace: session, name: "Plan", input: {}, by };
	const thing = (await page.things.make(made)) as PlanId;
	await written(session, thing, "Faster start", steps);
	function Shown() {
		const hold = useThing(PlanKind, session, thing, PLAN_READ);
		return hold.kind === "ready" ? (
			<PlanScreen held={hold.held} route={NO_ROUTE} thing={thing} workspace={session} />
		) : null;
	}
	// As tall as a page gives it.
	page.render(
		<div style={{ height: 600 }}>
			<Shown />
		</div>,
	);
	await page.screen.findByText(/^(Waiting for approval|Đang chờ duyệt)/);
	await settled();
	return { page, session, thing };
}

/** Longer than the buttons take no press after what they offer changed. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 900));
const calls = (on: ComponentPage) => on.calls.log.map(({ method, args }) => [method, ...args]);

it("shows the steps live, keeps a note, sends the notes and approves the plan shown", async () => {
	const { page: on, session, thing } = await opened("editor");
	await on.screen.findByText("Waiting for approval · 0 of 2 done");
	on.screen.getByText("Check: npm run bench");
	on.screen.getByText("Replan if: the disk is the limit");
	await on.loaded();
	assert.ok(on.screen.queryByRole("button", { name: "Send notes" }) === null);

	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	await on.user.type(on.screen.getByRole("textbox", { name: "Note on measure" }), "Cold start too");
	await on.user.click(on.screen.getByRole("button", { name: "Save" }));
	await on.screen.findByText("Your note: Cold start too");
	// The note shows before its save is answered; only then does its form close, which moves the buttons below it.
	await waitFor(() => assert.ok(on.screen.queryByRole("textbox", { name: "Note on measure" }) === null));
	await settled();
	await on.user.click(await on.screen.findByRole("button", { name: "Send notes" }));
	await waitFor(() => assert.equal(calls(on).length, 2));
	assert.deepEqual(calls(on).at(-1), ["sendNotes", { rev: 1 }]);
	await waitFor(() => assert.ok(on.screen.queryByRole("button", { name: "Send notes" }) === null));
	await on.loaded();
	await settled();
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await waitFor(() => assert.equal(calls(on).length, 3));
	assert.deepEqual(calls(on).at(-1), ["approve", { rev: 1 }]);

	await on.screen.findByText("Running · 0 of 2 done");
	await done(session, thing, "measure", "bench: 820 ms");
	await on.screen.findByText("Running · 1 of 2 done");
	assert.equal(on.screen.queryByText("Proof: bench: 820 ms"), null);
	on.screen.getByText("Replan if: the disk is the limit");
	await settled();
	await on.user.click(on.screen.getByRole("button", { name: "1 done" }));
	on.screen.getByText("Proof: bench: 820 ms");
	on.screen.getByText("Check: npm run bench");
	assert.ok(on.screen.queryByRole("button", { name: "Approve and run" }) === null);
	assert.deepEqual(on.errors, []);
});

it("keeps a note being typed when its step gets done, and the step open while it has one", async () => {
	const { page: on, session, thing } = await opened("editor");
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await on.screen.findByText("Running · 0 of 2 done");
	await on.loaded();
	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	const box = on.screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Note on measure" });
	await on.user.type(box, "Cold");
	await done(session, thing, "measure", "bench: 820 ms");
	await on.screen.findByText("Running · 1 of 2 done");
	assert.equal(document.activeElement, box);
	await on.user.type(box, " start");
	await on.user.click(on.screen.getByRole("button", { name: "Save" }));
	await on.screen.findByText("Your note: Cold start");
	assert.equal(on.screen.queryByRole("button", { name: "1 done" }), null);
	// Its note sent, the step goes under the fold.
	await settled();
	await on.user.click(await on.screen.findByRole("button", { name: "Send notes" }));
	await on.screen.findByRole("button", { name: "1 done" });
	assert.equal(on.screen.queryByText("Proof: bench: 820 ms"), null);
});

it("folds the done steps together, open for as long as a person wants, and keeps their numbers", async () => {
	const steps = Array.from({ length: 5 }, (_, at) => ({ id: `s${at + 1}`, task: `Do part ${at + 1}` }));
	const { page: on, session, thing } = await opened("editor", steps);
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await on.screen.findByText("Running · 0 of 5 done");
	for (const id of ["s1", "s2", "s3"]) await done(session, thing, id, `proof of ${id}`);
	const fold = await on.screen.findByRole("button", { name: "3 done" });
	const shown = () => [...document.querySelectorAll<HTMLLIElement>("ol > li")].map(({ value }) => value);
	const triangle = () => getComputedStyle(on.screen.getByText(/^\d+ done$/)).listStyleType;
	assert.deepEqual(shown(), [4, 5]);
	assert.equal(triangle(), "disclosure-closed");
	await on.loaded();
	await on.user.click(fold);
	assert.deepEqual(shown(), [1, 2, 3, 4, 5]);
	assert.equal(triangle(), "disclosure-open");
	await done(session, thing, "s4", "proof of s4");
	await on.screen.findByRole("button", { name: "4 done" });
	for (const id of ["s1", "s2", "s3", "s4"]) on.screen.getByText(`Proof: proof of ${id}`);
	// The keyboard goes on from the fold when a note's form closes and its step goes under it.
	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	await settled();
	await on.user.click(on.screen.getByRole("button", { name: "3 more done" }));
	assert.deepEqual(shown(), [1, 5]);
	on.screen.getByRole("button", { name: "Cancel" }).focus();
	await on.user.keyboard("{Enter}");
	await waitFor(() => assert.deepEqual(shown(), [5]));
	assert.equal(document.activeElement?.textContent, "4 done");
});

for (const width of [380, 1200])
	it(`only folds by a double press on the fold, also where Plan mode comes under the pointer, ${width} wide`, async () => {
		const steps = Array.from({ length: 9 }, (_, at) => ({ id: `s${at + 1}`, task: `Do part ${at + 1}` }));
		const { page: on, session, thing } = await opened("editor", steps);
		await on.setViewport({ width, height: 844, phone: false });
		await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
		await on.screen.findByText("Running · 0 of 9 done");
		for (const { id } of steps.slice(0, 8)) await done(session, thing, id, "proof");
		const fold = await on.screen.findByRole("button", { name: "8 done" });
		await on.loaded();
		await settled();
		const isOpen = () => fold.getAttribute("aria-expanded");
		const scroller = document.querySelector("ol")!.parentElement!;
		const row = on.screen.getByRole("switch", { name: /Plan mode/ }).closest("ul")!;
		const before = calls(on);
		for (const gap of [60, 250, 500]) {
			await twice(on, "8 done", gap);
			assert.equal(isOpen(), "true", `opens once, ${gap}`);
			await settled();
			// Folded, the page is too short to scroll: what is above the fold comes down to where it was.
			const { top, height } = row.getBoundingClientRect();
			const place = fold.getBoundingClientRect();
			scroller.scrollTop += place.top + place.height / 2 - (top + height / 2);
			const { left, top: at, width: wide, height: high } = fold.getBoundingClientRect();
			await twice(on, "8 done", gap);
			assert.equal(
				row.contains(document.elementFromPoint(left + wide / 2, at + high / 2)),
				true,
				"Plan mode is there",
			);
			assert.equal(isOpen(), "false", `folds once, ${gap}`);
			await settled();
			assert.deepEqual(calls(on), before, `${gap}`);
		}
		fold.focus();
		await on.user.keyboard("{Enter}");
		await after(120);
		await on.user.keyboard("{Enter}");
		assert.equal(isOpen(), "true", "Enter");
		await agent(session, thing, { task: "Go" });
		const stop = await on.screen.findByRole("button", { name: "Stop" });
		await settled();
		await on.user.click(fold);
		stop.click();
		await settled();
		assert.deepEqual(calls(on), before, "Stop");
		stop.click();
		await waitFor(() => assert.deepEqual(calls(on), [...before, ["stopGoal", {}]]));
		await on.loaded();
	});

it("keeps a phone's page as wide as the screen with the longest step id", async () => {
	const id = "a".repeat(48);
	const { page: on, session, thing } = await opened("editor", [{ id, task: "Measure" }, STEPS[1]!]);
	await on.setViewport({ width: 390, height: 844, phone: true });
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await on.screen.findByText("Running · 0 of 2 done");
	await done(session, thing, id, "bench: 820 ms");
	const fold = await on.screen.findByRole("button", { name: "1 done" });
	const fits = () => {
		for (const one of document.querySelectorAll("li, button, [role=switch], h2"))
			assert.ok(one.getBoundingClientRect().right <= 390, one.textContent ?? "");
		assert.ok(document.documentElement.scrollWidth <= 390);
	};
	fits();
	await on.loaded();
	await on.user.click(fold);
	on.screen.getByText("Proof: bench: 820 ms");
	fits();
});

for (const phone of [false, true])
	it(`ends goal mode while the agent keeps changing the plan, ${phone ? "on a phone" : "on a desktop"}`, async () => {
		const { page: on, session, thing } = await opened("editor");
		if (phone) await on.setViewport({ width: 390, height: 844, phone });
		await agent(session, thing, { task: "Start in a second" });
		await on.user.mouse.move(await on.screen.findByRole("button", { name: "Stop" }));
		for (let change = 0; change < 6; change++) {
			await agent(session, thing, { goal: `Goal ${change}`, steps: STEPS });
			await on.screen.findByText(`Goal ${change}`);
			await after(200);
		}
		await agent(session, thing, { goal: "Last", steps: STEPS });
		await on.screen.findByText("Last");
		await on.user.mouse.down();
		await on.user.mouse.up();
		await waitFor(() => assert.deepEqual(calls(on), [["stopGoal", {}]]));
		await on.loaded();
	});

for (const width of [380, 1200])
	for (const [role, name, call] of [
		["button", "Stop", ["stopGoal", {}]],
		["switch", /Plan mode/, ["setMode", { on: false }]],
	] as const)
		it(`changes nothing by a double press that opens the page under ${name}, ${width} wide`, async () => {
			const { page: on, session, thing } = await opened("editor");
			await on.setViewport({ width, height: 844, phone: false });
			await agent(session, thing, { task: "Start in a second" });
			const control = () => on.screen.findByRole(role, { name });
			const { x, y, width: wide, height } = (await control()).getBoundingClientRect();
			const at = { position: "fixed", left: x, top: y, width: wide, height } as const;
			function Card() {
				const [open, setOpen] = useState(false);
				const hold = useThing(PlanKind, session, thing, PLAN_READ);
				if (hold.kind !== "ready") return null;
				return open ? (
					<PlanScreen held={hold.held} route={NO_ROUTE} thing={thing} workspace={session} />
				) : (
					<button onClick={() => setOpen(true)} style={at} type="button">
						Open the plan
					</button>
				);
			}
			for (const gap of [100, 250, 450]) {
				on.render(<Card key={gap} />);
				await on.user.mouse.move(await on.screen.findByRole("button", { name: "Open the plan" }));
				for (const wait of [gap, 0]) {
					await on.user.mouse.down();
					await on.user.mouse.up();
					await after(wait);
				}
				await settled();
				assert.equal(JSON.stringify(calls(on)), "[]", `${gap}`);
				const under = document.elementFromPoint(x + wide / 2, y + height / 2);
				assert.equal((await control()).contains(under), true, "the control is under the pointer");
				on.render(<Card key={`${gap} by keyboard`} />);
				(await on.screen.findByRole("button", { name: "Open the plan" })).click();
				(await control()).focus();
				await on.user.keyboard("{Enter}");
				await settled();
				assert.equal(JSON.stringify(calls(on)), "[]", `${gap}, Enter`);
			}
			await on.user.mouse.down();
			await on.user.mouse.up();
			await waitFor(() => assert.deepEqual(calls(on), [call]));
			await on.loaded();
		});

it("has the Plan mode row as wide as the plan below it", async () => {
	const task = "Measure the start of every page ".repeat(12).trim();
	const { page: on } = await opened("editor", [{ id: "measure", task }]);
	for (const width of [380, 1200]) {
		await on.setViewport({ width, height: 844, phone: false });
		await after(100);
		const row = on.screen
			.getByRole("switch", { name: /Plan mode/ })
			.closest("ul")!
			.getBoundingClientRect();
		const steps = document.querySelector("ol")!;
		const column = steps.parentElement!.getBoundingClientRect();
		assert.ok(steps.getBoundingClientRect().width > 300, "the plan is wide");
		assert.deepEqual([row.left, row.right], [column.left + 16, column.right - 16], `${width}`);
	}
});

it("has the Plan mode row as wide as the page above a short plan", async () => {
	const { page: on } = await opened("editor");
	for (const width of [380, 1200]) {
		await on.setViewport({ width, height: 844, phone: false });
		await after(100);
		const row = on.screen.getByRole("switch", { name: /Plan mode/ }).closest("ul")!;
		const page = document.querySelector("ol")!.parentElement!.parentElement!;
		assert.equal(row.getBoundingClientRect().width, page.clientWidth - 32, `${width}`);
	}
});

it("takes no approval of a plan that only just changed", async () => {
	const { page: on, session, thing } = await opened("editor");
	const approve = on.screen.getByRole("button", { name: "Approve and run" });
	await agent(session, thing, { goal: "Another", steps: STEPS });
	await on.screen.findByText("Another");
	approve.click();
	await settled();
	assert.deepEqual(calls(on), []);
	await on.user.click(approve);
	await waitFor(() => assert.deepEqual(calls(on), [["approve", { rev: 2 }]]));
	await on.loaded();
});

const GAPS = [0, 60, 120, 250, 350, 500, 700];
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Presses the mouse twice where button `name` is, `gap` apart, whatever is there by then. */
async function twice(on: ComponentPage, name: string, gap: number) {
	await on.user.mouse.move(await on.screen.findByRole("button", { name }));
	for (const wait of [gap, 0]) {
		await on.user.mouse.down();
		await on.user.mouse.up();
		await after(wait);
	}
}

/** Writes and saves a note on the first step. */
async function noted(on: ComponentPage) {
	await on.user.click((await on.screen.findAllByRole("button", { name: "Add note" }))[0]!);
	await on.user.type(on.screen.getByRole("textbox", { name: "Note on measure" }), "Cold start too");
	await on.user.click(on.screen.getByRole("button", { name: "Save" }));
	await on.screen.findByRole("button", { name: "Send notes" });
	await settled();
	await on.loaded();
}
const left = (on: ComponentPage, name: string) => on.screen.getByRole("button", { name }).getBoundingClientRect().left;

it("does not approve by a double press on Send notes, however far apart, and Approve keeps its place", async () => {
	const { page: on } = await opened("editor");
	const sent: string[] = [];
	for (const gap of GAPS) {
		await noted(on);
		const place = left(on, "Approve and run");
		await twice(on, "Send notes", gap);
		await waitFor(() => assert.equal(on.screen.queryByRole("button", { name: "Send notes" }), null));
		assert.equal(left(on, "Approve and run"), place);
		await settled();
		await on.loaded();
		sent.push("note", "sendNotes");
		assert.deepEqual(
			calls(on).map(([method]) => method),
			sent,
			`${gap}`,
		);
	}
	await on.user.click(on.screen.getByRole("button", { name: "Approve and run" }));
	await on.screen.findByText("Running · 0 of 2 done");
});

for (const gap of GAPS)
	it(`does not send notes by a double press on Approve and run, ${gap} ms apart`, async () => {
		const { page: on } = await opened("editor");
		await noted(on);
		await twice(on, "Approve and run", gap);
		await on.screen.findByText("Running · 0 of 2 done");
		await settled();
		assert.deepEqual(
			calls(on).map(([method]) => method),
			["note", "approve"],
		);
	});

for (const phone of [false, true])
	it(`keeps Send notes in its own place without Approve, ${phone ? "on a phone" : "on a desktop"}`, async () => {
		const { page: on } = await opened("editor");
		if (phone) await on.setViewport({ width: 390, height: 844, phone });
		await noted(on);
		const place = left(on, "Send notes");
		const approve = on.screen.getByRole("button", { name: "Approve and run" }).getBoundingClientRect();
		await on.user.click(on.screen.getByRole("button", { name: "Send notes" }));
		await waitFor(() => assert.equal(on.screen.queryByRole("button", { name: "Send notes" }), null));
		await settled();
		await on.loaded();
		await on.user.click(on.screen.getByRole("button", { name: "Approve and run" }));
		await on.screen.findByText("Running · 0 of 2 done");
		await settled();
		await noted(on);
		assert.equal(left(on, "Send notes"), place);
		assert.ok(place >= approve.right, `${place} beside ${approve.right}`);
	});

it("does not open a note's form again by a second Enter on Cancel", async () => {
	const { page: on } = await opened("editor");
	await on.user.click((await on.screen.findAllByRole("button", { name: "Add note" }))[0]!);
	on.screen.getByRole("button", { name: "Cancel" }).focus();
	await on.user.keyboard("{Enter}");
	await after(120);
	await on.user.keyboard("{Enter}");
	assert.equal(on.screen.queryByRole("textbox", { name: "Note on measure" }), null);
	assert.equal(document.activeElement?.textContent, "Add note");
});

for (const phone of [false, true])
	it(`does nothing more by a second press on Cancel, whatever came there, ${phone ? "on a phone" : "on a desktop"}`, async () => {
		const { page: on, session, thing } = await opened("editor");
		if (phone) await on.setViewport({ width: 390, height: 844, phone });
		await agent(session, thing, { task: "Start in a second" });
		await on.screen.findByRole("button", { name: "Stop" });
		await on.loaded();
		const before = calls(on);
		const box = (name: string) => on.screen.queryByRole<HTMLTextAreaElement>("textbox", { name });
		const press = async (one: HTMLElement) => {
			// On a phone a button's middle may lie below what scrolls: the mouse would press what is there instead.
			one.scrollIntoView({ block: "nearest" });
			await on.user.mouse.move(one);
			await on.user.mouse.down();
			await on.user.mouse.up();
		};
		const add = (at: number) => on.screen.getAllByRole("button", { name: "Add note" })[at]!;
		for (const gap of [60, 250, 500])
			for (const next of [
				() => add(1),
				() => on.screen.getByRole("button", { name: "Stop" }),
				() => on.screen.getByRole("switch", { name: /Plan mode/ }),
			]) {
				await settled();
				await press(add(0));
				await press(on.screen.getByRole("button", { name: "Cancel" }));
				await waitFor(() => assert.equal(box("Note on measure"), null));
				await after(gap);
				await press(next());
				await settled();
				assert.equal(on.screen.queryAllByRole("textbox").length, 0, `${gap}`);
				assert.deepEqual(calls(on), before, `${gap}`);
			}
		await press(add(1));
		assert.ok(box("Note on cut"), "a press later opens it");
	});

for (const phone of [false, true])
	it(`does not switch Plan mode by a second press on Stop, ${phone ? "on a phone" : "on a desktop"}`, async () => {
		const { page: on, session, thing } = await opened("editor");
		if (phone) await on.setViewport({ width: 390, height: 844, phone });
		const row = on.screen.getByRole("switch", { name: /Plan mode/ }).closest("ul")!;
		const scroller = document.querySelector("ol")!.parentElement!;
		const page = scroller.parentElement!.parentElement!;
		const middle = (one: Element) => {
			const { left, top, width, height } = one.getBoundingClientRect();
			return { x: left + width / 2, y: top + height / 2 };
		};
		const press = async () => {
			await on.user.mouse.down();
			await on.user.mouse.up();
		};
		for (const gap of [60, 250, 500]) {
			await agent(session, thing, { task: "Start in a second" });
			const stop = await on.screen.findByRole("button", { name: "Stop" });
			await on.loaded();
			// Scrolled to its end, the page gets shorter without the goal: Plan mode comes down to where Stop was.
			page.style.height = "200px";
			const over = middle(stop).y - middle(row).y;
			page.style.height = `${200 + scroller.scrollHeight - scroller.clientHeight - over}px`;
			scroller.scrollTop = scroller.scrollHeight;
			await settled();
			const before = calls(on);
			const at = middle(stop);
			await on.user.mouse.move(at);
			await press();
			await waitFor(() => assert.equal(stop.isConnected, false));
			await after(gap);
			assert.equal(row.contains(document.elementFromPoint(at.x, at.y)), true, "Plan mode is there");
			await press();
			await settled();
			assert.deepEqual(calls(on), [...before, ["stopGoal", {}]], `${gap}`);
		}
		const before = calls(on);
		await press();
		await waitFor(() => assert.deepEqual(calls(on), [...before, ["setMode", { on: false }]]));
		await on.loaded();
	});

it("keeps another note being written by a second press on Cancel", async () => {
	const { page: on } = await opened("editor");
	await on.loaded();
	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	await on.user.click(on.screen.getByRole("button", { name: "Add note" }));
	const box = on.screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Note on cut" });
	await on.user.type(box, "Not the cache");
	await on.user.click(on.screen.getAllByRole("button", { name: "Cancel" })[0]!);
	await waitFor(() => assert.equal(on.screen.queryByRole("textbox", { name: "Note on measure" }), null));
	for (const name of ["Cancel", "Save"]) await on.user.click(on.screen.getByRole("button", { name }));
	await settled();
	assert.equal(box.isConnected && box.value, "Not the cache");
	assert.deepEqual(calls(on), []);
	await on.user.click(on.screen.getByRole("button", { name: "Cancel" }));
	await waitFor(() => assert.equal(box.isConnected, false));
});

it("puts the keyboard on the plan's state once its button is gone", async () => {
	const { page: on } = await opened("editor");
	await on.screen.findByText("Waiting for approval · 0 of 2 done");
	await on.loaded();
	on.screen.getByRole("button", { name: "Approve and run" }).focus();
	await on.user.keyboard("{Enter}");
	await waitFor(() => assert.ok(on.screen.queryByRole("button", { name: "Approve and run" }) === null));
	assert.equal(document.activeElement?.textContent, "Running · 0 of 2 done");
});

it("gives a finger 44 pixels, and a mouse the usual size", async () => {
	const { page: on, session, thing } = await opened("editor");
	await on.user.click(await on.screen.findByRole("button", { name: "Approve and run" }));
	await done(session, thing, "measure", "bench: 820 ms");
	await on.screen.findByRole("button", { name: "1 done" });
	await on.loaded();
	const heights = () =>
		on.screen
			.getAllByRole("button")
			.map((one: HTMLElement): number => Math.round(one.getBoundingClientRect().height));
	assert.ok(
		heights().every((height: number) => height < 44),
		heights().join(),
	);
	await on.setViewport({ width: 390, height: 844, phone: true });
	assert.ok(
		heights().every((height: number) => height >= 44),
		heights().join(),
	);
});

it("keeps Send notes in place when a note's form closes", async () => {
	const { page: on } = await opened("editor");
	await on.screen.findByText("Waiting for approval · 0 of 2 done");
	await on.loaded();
	await on.user.click(on.screen.getAllByRole("button", { name: "Add note" })[0]!);
	await on.user.type(on.screen.getByRole("textbox", { name: "Note on measure" }), "Cold start too");
	await on.user.click(on.screen.getByRole("button", { name: "Save" }));
	await waitFor(() => assert.ok(on.screen.queryByRole("textbox", { name: "Note on measure" }) === null));
	const top = () => on.screen.getByRole("button", { name: "Send notes" }).getBoundingClientRect().top;
	await settled();
	await on.user.click(on.screen.getByRole("button", { name: "Edit note" }));
	const open = top();
	await on.user.click(on.screen.getByRole("button", { name: "Cancel" }));
	await waitFor(() => assert.ok(on.screen.queryByRole("textbox", { name: "Note on measure" }) === null));
	assert.equal(top(), open);
});

it("says beside the buttons why an approval was refused, however long the plan", async () => {
	const steps = Array.from({ length: 12 }, (_, at) => ({ id: `s${at}`, task: "Do a part" }));
	const { page: on } = await opened("editor", steps);
	await on.screen.findByText("Waiting for approval · 0 of 12 done");
	await on.loaded();
	const approve = on.screen.getByRole("button", { name: "Approve and run" });
	on.calls.refuse(PlanKind.contract, "approve", new Error("No"));
	await on.user.click(approve);
	const shown = (await on.screen.findByRole("alert")).getBoundingClientRect();
	const button = approve.getBoundingClientRect();
	assert.ok(
		shown.height > 0 && shown.bottom <= button.top && button.top - shown.bottom < 40,
		`${shown.bottom}, ${button.top}`,
	);
});

it("gives a reader the plan without controls", async () => {
	const { page: on } = await opened("viewer");
	await on.screen.findByText("Faster start");
	await on.loaded();
	assert.equal(on.screen.queryAllByRole("button").length, 0);
});

/** The settings' page of a person who may change them. */
async function settings() {
	const on = await componentPage({ as: "admin", builtIns: BUILT_INS });
	const { team } = on;
	const thing = await on.make(SettingsKind, { name: "Orchestrator" });
	function Shown() {
		const hold = useThing(SettingsKind, team, thing, SETTINGS_READ);
		return hold.kind === "ready" ? (
			<SettingsPart held={hold.held} kept={null} readOnly={false} route={NO_ROUTE} thing={thing} workspace={team} />
		) : null;
	}
	on.render(<Shown />);
	// The Level row still moves while the page loads.
	await on.screen.findByRole("switch", { name: /Run plans without approval/ });
	await on.loaded();
	return on;
}

it("has a level run plans, and no level again", async () => {
	const on = await settings();
	await on.user.click(await on.screen.findByRole("combobox", { name: /Level/ }));
	await on.user.click(await on.screen.findByRole("option", { name: "Hard" }));
	await waitFor(() => assert.equal(calls(on).length, 1));
	assert.deepEqual(calls(on), [["set", { executor: { level: "hard" } }]]);
	await waitFor(() => assert.match(on.screen.getByRole("combobox", { name: /Level/ }).textContent!, /Hard/));
	await on.loaded();
	await on.user.click(await on.screen.findByRole("combobox", { name: /Level/ }));
	await on.user.click(await on.screen.findByRole("option", { name: "No level" }));
	await waitFor(() => assert.equal(calls(on).length, 2));
	assert.deepEqual(calls(on), [
		["set", { executor: { level: "hard" } }],
		["set", { executor: null }],
	]);
	assert.deepEqual(on.errors, []);
});

it("turns auto off in Settings", async () => {
	const on = await settings();
	await on.user.click(await on.screen.findByRole("switch", { name: /Run plans without approval/ }));
	await waitFor(() => assert.equal(calls(on).length, 1));
	assert.deepEqual(calls(on), [["set", { auto: false }]]);
});

it("offers the commands that match", async () => {
	let items: readonly TextItem[] = [];
	const report = (found: { readonly items: readonly TextItem[] }) => {
		items = found.items;
	};
	const props = { where: {} as never, scope: {} as never, report };
	const page = await componentPage({ builtIns: BUILT_INS });
	page.render(<CommandSource {...props} query="g" />);
	await waitFor(() => assert.ok(items.length > 0));
	assert.deepEqual(
		items.map(({ key }) => key),
		["goal", "grill-me"],
	);
});

it("speaks Vietnamese, and fits 380 pixels", async () => {
	const { page: on } = await opened("editor", STEPS, "vi");
	await on.setViewport({ width: 380, height: 844, phone: true });
	await on.screen.findByText("Đang chờ duyệt · xong 0/2");
	on.screen.getByText("Kiểm tra: npm run bench");
	on.screen.getByRole("button", { name: "Duyệt và chạy" });
	const wide = [...document.querySelectorAll("#root *")].filter(
		(one) => one.checkVisibility() && one.getBoundingClientRect().right > 380.5,
	);
	assert.deepEqual(
		wide.map((one) => one.textContent),
		[],
	);
	await on.user.click(on.screen.getAllByRole("button", { name: "Thêm ghi chú" })[0]!);
	on.screen.getByRole("textbox", { name: "Ghi chú cho measure" });
});
