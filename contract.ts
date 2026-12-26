// Two kinds. A plan lives in a session: its steps, how far they are, plan mode and goal mode. The settings, seeded in Pi,
// say whether plans run without approval and which model runs them.
import {
	admin,
	arr,
	bool,
	editor,
	type IdOf,
	int,
	method,
	nul,
	obj,
	oneOf,
	opt,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { ModelChoice } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { orchestratorPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

const Long = str({ min: 1, max: 4_000 });
const StepId = str({ min: 1, max: 48 });
const Lines = (max: number) => opt(arr(str({ min: 1, max: 1_000 }), { max }));
const STEP = {
	id: StepId,
	task: str({ min: 1, max: 8_000 }),
	files: Lines(100),
	verify: Lines(20),
	replanIf: Lines(20),
};

export const Steps = arr(obj(STEP), { min: 1, max: 30 });
export const PlanGoal = Long;
export const Proof = Long;
export const StepName = StepId;
export const GoalTask = Long;

export const PlanState = obj({
	on: bool(),
	rev: int({ min: 0 }),
	goal: str(),
	steps: arr(obj({ ...STEP, status: oneOf("pending", "running", "done"), proof: opt(str()), note: opt(str()) })),
	phase: oneOf("plan", "execute", "review", "complete"),
	executor: union([ModelChoice, nul()]),
	outcome: str(),
	until: union([obj({ task: str(), rounds: int({ min: 0 }) }), nul()]),
});

export const PlanKind = orchestratorPlugin.thing("plan", {
	version: 1,
	make: { atLeast: editor },
	state: { plan: PlanState },
	methods: {
		/** Read only while the settings in effect name a level: `executor`, its model. The server takes the rest from them. */
		write: method(
			obj({ goal: PlanGoal, steps: Steps, auto: bool(), executor: union([ModelChoice, nul()]) }),
			PlanState,
		),
		done: method(obj({ step: StepId, proof: Proof }), PlanState),
		replan: method(obj({ reason: Long }), PlanState),
		finish: method(obj({ proof: Proof }), PlanState),
		setGoal: method(obj({ task: union([GoalTask, nul()]), rounds: int({ min: 0 }) }), PlanState),
		setMode: method(obj({ on: bool() })),
		note: method(obj({ step: StepId, text: str({ max: 2_000 }) })),
		sendNotes: method(obj({ rev: int() })),
		approve: method(obj({ rev: int() })),
		stopGoal: method(obj({})),
	},
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["plan"], atLeast: viewer },
		work: {
			label: messages.message("tickWork"),
			for: "agents",
			gives: ["read", "write", "done", "replan", "finish", "setGoal"],
			atLeast: editor,
		},
		// For people alone: an agent never approves its own plan.
		steer: {
			label: messages.message("tickSteer"),
			for: "people",
			gives: ["read", "setMode", "note", "sendNotes", "approve", "stopGoal"],
			atLeast: editor,
		},
	},
	input: obj({ on: opt(bool()) }),
});

export type PlanId = IdOf<typeof PlanKind>;

export const Level = oneOf("easy", "medium", "hard");
export type Level = Static<typeof Level>;
export const LEVELS: readonly Level[] = ["easy", "medium", "hard"];

/** What runs plans: a model, the model of a level at the time a plan is written, or the session's agent. */
const Executor = union([ModelChoice, obj({ level: Level }), nul()]);
export const SettingsV1 = obj({ auto: bool(), executor: union([ModelChoice, nul()]) });
export const Settings = obj({ auto: bool(), executor: Executor });
export type Settings = Static<typeof Settings>;
export const FIRST_SETTINGS: Settings = { auto: true, executor: null };
export const levelOf = (executor: Settings["executor"]): Level | undefined =>
	executor !== null && "level" in executor ? executor.level : undefined;

export const SettingsKindV1 = orchestratorPlugin.thing("settings", {
	version: 1,
	override: true,
	make: { atLeast: admin, for: "people" },
	seed: { name: "Orchestrator", input: {} },
	state: { settings: SettingsV1 },
	methods: { set: method(obj({ auto: opt(bool()), executor: opt(union([ModelChoice, nul()])) })) },
	ticks: {
		read: { label: messages.message("tickRead"), gives: ["settings"], atLeast: viewer },
		edit: { label: messages.message("tickEdit"), for: "people", gives: ["read", "set"], atLeast: admin },
	},
	input: obj({}),
});

/** Version 2: `executor` may name a level. */
export const SettingsKind = SettingsKindV1.evolve((e) =>
	e.state("settings", Settings).args("set", obj({ auto: opt(bool()), executor: opt(Executor) })),
);
