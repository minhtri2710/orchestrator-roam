// What the model reads: plan mode's rules, the phase it is in, and goal mode's audits.
import { SUBAGENTS } from "./names.ts";
import { GOAL_MAX_ROUNDS, type Plan } from "./plan.ts";

const TOOLS = "beowulf__orchestrator__plan__";

/** What the main agent does next. */
export function nextFor(plan: Plan): string {
	const running = plan.steps.find(({ status }) => status === "running");
	if (plan.phase === "plan" && plan.steps.length > 0)
		return "The plan waits for a person's approval in the plan view. End your turn; you hear when it is approved or commented on.";
	if (plan.phase === "plan")
		return `No plan yet${plan.outcome === "" ? "" : ` (the last one was dropped: ${JSON.stringify(plan.outcome)})`}. Questions need none. Before any change, even a small one, read what it touches, then call ${TOOLS}write. Change nothing before the plan runs, through bash either.`;
	if (plan.phase === "review")
		return `Every step is done. Check the result against the goal and each step's proof (${TOOLS}read). Then call ${TOOLS}finish with what proves it, or ${TOOLS}write with corrective steps.`;
	if (plan.phase === "complete") return "The plan is complete.";
	if (plan.executor === null)
		return `Do step ${JSON.stringify(running?.id)} yourself, run its checks, then call ${TOOLS}done with the proof (commands with exit status, files with lines): the next step starts. If something the plan relies on is not true, call ${TOOLS}replan. Never weaken a test to make a check pass.`;
	return `A subagent runs this plan, now at step ${JSON.stringify(running?.id)}. If you have not started it, call ${SUBAGENTS}spawn with ${JSON.stringify({ name: `plan-${plan.rev}`, model: plan.executor, task: EXECUTOR_TASK })}. If it stopped early, send it a message to go on. Do not change files meanwhile; you review once every step is done.`;
}

/** What the subagent that carries out a plan is told; its start is known by it. */
export const EXECUTOR_TASK = `Run the plan that ${TOOLS}read gives. Do the running step, run its checks, then call ${TOOLS}done with its id and the proof (commands with exit status, files with lines); the next step starts. Repeat until no step is left, then report briefly. If something the plan relies on is not true, call ${TOOLS}replan and stop. Never weaken a test to make a check pass.`;

export function planSection(plan: Plan): string | undefined {
	return plan.on ? `Plan mode is on. ${nextFor(plan)}` : undefined;
}

export function goalSection({ until }: Plan): string | undefined {
	if (until === null) return undefined;
	return [
		"Goal mode is on. The goal, as the person set it:",
		until.task,
		"- Work until it is met; do not stop at a plan, a partial result or a question the code can answer.",
		"- Before you claim it is met, list each deliverable with its evidence: commands with exit status, files with line numbers.",
		"- Only when each has its evidence, end your reply with GOAL_COMPLETE alone on its last line.",
		"- If only the person can unblock you, say what you need and end with GOAL_BLOCKED alone on its last line.",
	].join("\n");
}

export function goalAudit(task: string, round: number): string {
	return [
		`[goal audit ${round}/${GOAL_MAX_ROUNDS}] The goal is not marked complete. Goal: ${task}`,
		"List each deliverable and its concrete evidence, or what is still missing. Then do the next missing piece.",
		"End with GOAL_COMPLETE alone on the last line once all have evidence, or GOAL_BLOCKED if only the person can help.",
	].join("\n");
}

export function goalMark(reply: string): "complete" | "blocked" | undefined {
	const last = reply.trimEnd().split("\n").at(-1)?.trim();
	return last === "GOAL_COMPLETE" ? "complete" : last === "GOAL_BLOCKED" ? "blocked" : undefined;
}

const notesIn = (plan: Plan) =>
	plan.steps.flatMap(({ id, status, note }) => (note === undefined ? [] : [`- ${id} [${status}]: ${note}`]));

/** A person's approval as their message to the agent, with the notes they had not sent. */
export function approvedText(plan: Plan): string {
	const notes = notesIn(plan);
	const goal = plan.goal.trim().replace(/\s+/g, " ");
	const title = goal.length > 80 ? `${goal.slice(0, 79)}…` : goal;
	const size = plan.steps.length === 1 ? "1 step" : `${plan.steps.length} steps`;
	const said =
		notes.length === 0
			? []
			: [
					"My notes are part of the approval. Follow them, and give them to the subagent if one runs the plan:",
					...notes,
				];
	// People read it as their own words: how to go on stands in the prompt and in the read tool's answer.
	return [`Approved: ${title} (${size}).`, "Go on with it now: reading the plan says what comes next.", ...said].join(
		"\n",
	);
}

/** A person's notes as their message to the agent; undefined without notes. */
export function notesMessage(plan: Plan): string | undefined {
	const notes = notesIn(plan);
	if (notes.length === 0) return undefined;
	return [
		"[plan notes] My notes on the plan's steps:",
		...notes,
		`Answer each: write a revised plan with ${TOOLS}write when a note changes a step, pass it on to the subagent running the plan, or reply when it is a question.`,
	].join("\n");
}
