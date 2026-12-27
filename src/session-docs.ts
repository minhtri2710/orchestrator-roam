// What the session's worker keeps beside the plan, in the session's own store.
import { defineDoc } from "@earendil-works/pi-roam/v1/worker";
import { orchestratorPlugin } from "../plugin.ts";

/** The number of the plan that was there when each subagent was started, by its name. */
export const StartedDoc = defineDoc<{ plans: Record<string, number> }>({
	kind: orchestratorPlugin.id("started"),
	version: 1,
	scope: "session",
	initial: () => ({ plans: {} }),
	checkpointWhen: () => true,
});
