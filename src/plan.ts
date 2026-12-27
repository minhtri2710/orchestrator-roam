// The plan's state and its moves, pure: the server applies them, the worker and the page read the result.
import type { ModelChoice } from "@earendil-works/pi-roam/v1/harness";

export type StepInput = {
	id: string;
	task: string;
	files?: string[];
	verify?: string[];
	replanIf?: string[];
};
export type Step = StepInput & { status: "pending" | "running" | "done"; proof?: string; note?: string };
export type Plan = {
	/** Plan mode: while on, edits wait for a running plan. */
	on: boolean;
	/** Counts the plans written here: an approval or notes for an older one are refused. */
	rev: number;
	goal: string;
	steps: Step[];
	phase: "plan" | "execute" | "review" | "complete";
	/** The model a subagent runs the plan on; null: the session's main agent runs it itself. */
	executor: ModelChoice | null;
	/** Why the last plan was dropped, or what the review found. */
	outcome: string;
	/** Goal mode: what to keep working on, and the audits sent for it. */
	until: { task: string; rounds: number } | null;
};

export const NO_PLAN: Plan = {
	on: false,
	rev: 0,
	goal: "",
	steps: [],
	phase: "plan",
	executor: null,
	outcome: "",
	until: null,
};

export const GOAL_MAX_ROUNDS = 20;

/** Turns plan mode on or off; turned on after a finished plan, it starts empty. */
export function setMode(plan: Plan, on: boolean): Plan {
	if (!on || plan.phase !== "complete") return { ...plan, on };
	return { ...plan, on, phase: "plan", goal: "", steps: [], outcome: "" };
}

export function writePlan(
	plan: Plan,
	next: { goal: string; steps: readonly StepInput[]; auto: boolean; executor: ModelChoice | null },
): Plan {
	const seen = new Set<string>();
	for (const { id } of next.steps) {
		if (seen.has(id)) throw new Error(`Duplicate plan step id: ${id}`);
		seen.add(id);
	}
	const written: Plan = {
		...plan,
		on: true,
		rev: plan.rev + 1,
		goal: next.goal,
		steps: next.steps.map((step) => ({ ...step, status: "pending" })),
		phase: "plan",
		executor: next.executor,
		outcome: "",
	};
	return next.auto ? approvePlan(written, written.rev) : written;
}

export function approvePlan(plan: Plan, rev: number): Plan {
	if (plan.rev !== rev) throw new Error("The plan changed since you read it");
	if (plan.phase !== "plan" || plan.steps.length === 0) throw new Error("There is no plan waiting for approval");
	return { ...plan, on: true, phase: "execute", steps: startNext(plan.steps) };
}

/** Takes an approval back, with plan mode as it was before (`on`), unless the plan has moved on since. */
export function unapprovePlan(plan: Plan, rev: number, on: boolean): Plan {
	if (plan.rev !== rev || plan.phase !== "execute" || plan.steps.some(({ status }) => status === "done")) return plan;
	return { ...plan, on, phase: "plan", steps: plan.steps.map((step) => ({ ...step, status: "pending" })) };
}

export function completeStep(plan: Plan, id: string, proof: string): Plan {
	const running = plan.phase === "execute" ? plan.steps.find(({ status }) => status === "running") : undefined;
	if (running === undefined) throw new Error("No step is running");
	if (running.id !== id) throw new Error(`Step ${id} is not running; the running step is "${running.id}"`);
	const steps = startNext(plan.steps.map((step) => (step.id === id ? { ...step, status: "done", proof } : step)));
	if (steps.some(({ status }) => status !== "done")) return { ...plan, steps };
	return plan.executor === null
		? { ...plan, steps, phase: "complete", on: false }
		: { ...plan, steps, phase: "review" };
}

export function finishPlan(plan: Plan, outcome: string): Plan {
	if (plan.phase !== "review") throw new Error("Only a plan in review, with every step done, can be finished");
	return { ...plan, phase: "complete", on: false, outcome };
}

export function dropPlan(plan: Plan, outcome: string): Plan {
	if (plan.phase !== "execute" && plan.phase !== "review") throw new Error("No plan is running");
	return { ...plan, phase: "plan", goal: "", steps: [], outcome };
}

export function noteStep(plan: Plan, id: string, note: string): Plan {
	if (!plan.steps.some((step) => step.id === id)) throw new Error(`There is no step ${id}`);
	return {
		...plan,
		steps: plan.steps.map((step) => {
			if (step.id !== id) return step;
			const { note: _, ...rest } = step;
			return note === "" ? rest : { ...rest, note };
		}),
	};
}

/** The notes on the plan's steps, by step. */
export const notesOf = (plan: Plan): Record<string, string> =>
	Object.fromEntries(plan.steps.flatMap(({ id, note }) => (note === undefined ? [] : [[id, note]])));

/** The plan with `notes` in place of those on its steps. */
export const withNotes = (plan: Plan, notes: Readonly<Record<string, string>>): Plan => ({
	...plan,
	steps: plan.steps.map(({ note: _, ...step }) => {
		const note = notes[step.id];
		return note === undefined ? step : { ...step, note };
	}),
});

/** Drops the notes that were sent, keeping one changed meanwhile. */
export function clearNotes(plan: Plan, sent: Plan): Plan {
	if (plan.rev !== sent.rev) return plan;
	return sent.steps.reduce(
		(now, { id, note }) => (now.steps.find((step) => step.id === id)?.note === note ? noteStep(now, id, "") : now),
		plan,
	);
}

function startNext(steps: readonly Step[]): Step[] {
	const next = steps.findIndex(({ status }) => status === "pending");
	return steps.map((step, index) => (index === next ? { ...step, status: "running" } : step));
}

/** Why an edit or write waits; undefined: it may run. A shell command is never held. */
export function heldBack(plan: Plan, main: boolean): string | undefined {
	if (!plan.on) return undefined;
	if (plan.phase === "execute" && (plan.executor === null || !main)) return undefined;
	if (plan.phase === "plan")
		return "Plan mode is on: files are read-only until a plan runs. Write the change as a plan, or wait for a person to approve the one you wrote.";
	if (plan.phase === "review")
		return "The plan is in review: files are read-only. Write a new plan with the corrective steps.";
	return "A subagent changes the files of this plan. Send it the change, or write a new plan.";
}
