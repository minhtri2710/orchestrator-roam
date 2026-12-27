import assert from "node:assert/strict";
import { it } from "node:test";
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import {
	approvePlan,
	clearNotes,
	completeStep,
	dropPlan,
	finishPlan,
	heldBack,
	NO_PLAN,
	noteStep,
	type Plan,
	setMode,
	unapprovePlan,
	writePlan,
} from "../src/plan.ts";
import { approvedText, goalMark, nextFor, notesMessage } from "../src/prompts.ts";

const steps = [
	{ id: "a", task: "First" },
	{ id: "b", task: "Second" },
];
const executor = { provider: "p", model: "m", thinking: "low" } as ModelChoice;
const written = (over: Partial<Parameters<typeof writePlan>[1]> = {}): Plan =>
	writePlan(NO_PLAN, { goal: "G", steps, auto: false, executor: null, ...over });
const statuses = (plan: Plan) => plan.steps.map(({ status }) => status);

it("waits for approval, or runs at once with auto", () => {
	const plan = written();
	assert.deepEqual([plan.on, plan.phase, statuses(plan)], [true, "plan", ["pending", "pending"]]);
	const auto = written({ auto: true });
	assert.deepEqual([auto.phase, statuses(auto)], ["execute", ["running", "pending"]]);
	assert.throws(() => written({ steps: [steps[0]!, steps[0]!] }), /Duplicate plan step id: a/);
});

it("refuses the approval of a changed, running or empty plan", () => {
	assert.throws(() => approvePlan(written(), 0), /changed/);
	assert.throws(() => approvePlan(written({ auto: true }), 1), /no plan waiting/);
	assert.throws(() => approvePlan(NO_PLAN, 0), /no plan waiting/);
});

it("takes an approval back only before a step is done", () => {
	const approved = approvePlan(written(), 1);
	assert.deepEqual(unapprovePlan(approved, 1, true), written());
	assert.deepEqual(unapprovePlan(approved, 1, false), { ...written(), on: false });
	const moved = completeStep(approved, "a", "exit 0");
	assert.equal(unapprovePlan(moved, 1, true), moved);
	assert.equal(unapprovePlan(approved, 2, true), approved);
});

it("runs steps in order and completes a direct plan with the last one", () => {
	const first = written({ auto: true });
	assert.throws(() => completeStep(first, "b", "x"), /the running step is "a"/);
	const second = completeStep(first, "a", "exit 0");
	assert.deepEqual([statuses(second), second.steps[0]?.proof], [["done", "running"], "exit 0"]);
	const end = completeStep(second, "b", "exit 0");
	assert.deepEqual([end.phase, end.on], ["complete", false]);
	assert.throws(() => completeStep(end, "b", "x"), /No step is running/);
});

it("puts a subagent's plan in review, which finish closes", () => {
	const plan = written({ auto: true, executor });
	assert.throws(() => finishPlan(plan, "x"), /in review/);
	const review = completeStep(completeStep(plan, "a", "1"), "b", "2");
	assert.deepEqual([review.phase, review.on], ["review", true]);
	assert.deepEqual([finishPlan(review, "ok").phase, finishPlan(review, "ok").on], ["complete", false]);
});

it("starts empty when plan mode is turned on after a finished plan", () => {
	const end = completeStep(completeStep(written({ auto: true }), "a", "1"), "b", "2");
	const again = setMode(end, true);
	assert.deepEqual([again.on, again.phase, again.steps], [true, "plan", []]);
	assert.match(heldBack(again, true)!, /read-only/);
	assert.equal(setMode(written({ auto: true }), false).phase, "execute");
});

it("drops a plan with the reason and keeps plan mode on", () => {
	const dropped = dropPlan(written({ auto: true }), "no such file");
	assert.deepEqual([dropped.on, dropped.phase, dropped.steps, dropped.outcome], [true, "plan", [], "no such file"]);
	assert.throws(() => dropPlan(dropped, "x"), /No plan is running/);
});

it("holds edits back by phase, and for the main agent alone while a subagent runs the plan", () => {
	assert.equal(heldBack(NO_PLAN, true), undefined);
	assert.match(heldBack(written(), false)!, /read-only/);
	assert.equal(heldBack(written({ auto: true }), true), undefined);
	const delegated = written({ auto: true, executor });
	assert.match(heldBack(delegated, true)!, /subagent/);
	assert.equal(heldBack(delegated, false), undefined);
	const reviewed = completeStep(completeStep(delegated, "a", "1"), "b", "2");
	for (const main of [true, false]) assert.match(heldBack(reviewed, main)!, /in review.*new plan/);
});

it("sends notes with their steps and clears only the ones sent", () => {
	const noted = noteStep(noteStep(written(), "a", "why?"), "b", "smaller");
	assert.match(notesMessage(noted)!, /- a \[pending\]: why\?\n- b \[pending\]: smaller/);
	const after = clearNotes(noteStep(noted, "b", "bigger"), noted);
	assert.deepEqual(
		after.steps.map(({ note }) => note),
		[undefined, "bigger"],
	);
	assert.equal(notesMessage(written()), undefined);
	assert.throws(() => noteStep(noted, "c", "x"), /no step c/);
});

it("names the chosen model in the subagent's spawn", () => {
	assert.match(
		nextFor(written({ auto: true, executor })),
		/pi__subagents__tools__spawn.*"model":\{"provider":"p","model":"m"/,
	);
});

it("says a person's approval in plain words, with the plan's goal and size", () => {
	const [first, ...rest] = approvedText({ ...written({ executor }), goal: `Faster\nstart ${"x".repeat(100)}` }).split(
		"\n",
	);
	assert.equal(first, `Approved: Faster start ${"x".repeat(66)}… (${written().steps.length} steps).`);
	assert.doesNotMatch(rest.join("\n"), /__|\{/);
});

it("reads the goal's mark on the last line only", () => {
	assert.equal(goalMark("All proven.\nGOAL_COMPLETE\n"), "complete");
	assert.equal(goalMark("Need a key.\nGOAL_BLOCKED"), "blocked");
	assert.equal(goalMark("I will write GOAL_COMPLETE later."), undefined);
});
