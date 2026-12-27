// What the session's worker keeps beside the plan, in the session's own store.
import { type ConversationId, defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { orchestratorPlugin } from "../plugin.ts";

/** The number of the plan there when each subagent was started, by its name; `runs`: it was given it to carry out. */
export const StartedDoc = defineDoc<{ plans: Record<string, { rev: number; runs: boolean }> }>({
	kind: orchestratorPlugin.id("started"),
	version: 1,
	scope: "session",
	initial: () => ({ plans: {} }),
	checkpointWhen: () => true,
});

/** The goal set last, and how many Stops its conversation had then: one more, and a person ended it. */
export const GoalDoc = defineDoc<{ goal: { task: string; conversation: ConversationId; stops: number } | null }>({
	kind: orchestratorPlugin.id("goal"),
	version: 1,
	scope: "session",
	initial: () => ({ goal: null }),
	checkpointWhen: () => true,
});
