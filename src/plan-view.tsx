// A session's plan beside the conversation: its steps live, a note per step, Send notes, Approve.
import { Button, Heading, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import {
	ErrorLine,
	RowList,
	SwitchRow,
	type ThingViewProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { type MouseEvent, useLayoutEffect, useRef, useState } from "react";
import type { PlanKind } from "../contract.ts";
import { messages } from "../messages.ts";
import type { Step } from "./plan.ts";
import styles from "./plan-view.module.css";

export const PLAN_READ = ["plan"] as const;

type Props = ThingViewProps<typeof PlanKind, typeof PLAN_READ>;
type Steer = NonNullable<Props["held"]["can"]["steer"]>;

const PHASES = {
	plan: "phasePlan",
	execute: "phaseExecute",
	review: "phaseReview",
	complete: "phaseComplete",
} as const;

const PADDING = "var(--spacing-large, 16px)";

/** After a change of what the buttons offer, a second press of a double one may still come: it was meant for before. */
const CALM_MS = 800;

/** Whether a press comes too soon after `offer` changed on the page, or first showed. Nothing shows it. */
function useTooSoon(offer: string) {
	const changed = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the time of each change of the offer
	useLayoutEffect(() => {
		changed.current = performance.now();
	}, [offer]);
	return (event: { readonly timeStamp: number }) => event.timeStamp - changed.current < CALM_MS;
}

export function PlanScreen({ held }: Props) {
	const { plan } = held.data;
	const steer = held.can.steer;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const state = useRef<HTMLParagraphElement>(null);
	const pressed = useRef<HTMLElement>(null);
	const noted = plan.steps.some(({ note }) => note !== undefined);
	const waiting = plan.phase === "plan" && plan.steps.length > 0;
	const tooSoon = useTooSoon(`${noted} ${waiting}`);
	// Only an approval is of a plan: nothing else waits when the agent writes a new one.
	const unread = useTooSoon(String(plan.rev));
	const [open, setOpen] = useState(false);
	/** How many notes' forms closed: that moves what is below, and above it at the page's end, under the pointer. */
	const [closed, setClosed] = useState(0);
	const closing = useTooSoon(String(closed));
	// The press that opened the page or the fold, closed a note's form or stopped the goal may be a double one: its
	// second changes neither plan mode, the goal nor the fold. What closes or goes can bring what is above it under the
	// pointer.
	const opening = useTooSoon(`${open} ${closed} ${plan.until === null}`);
	const press = (step: Parameters<typeof action.run>[0]) => (event: MouseEvent<HTMLElement>) => {
		if (tooSoon(event)) return;
		pressed.current = event.currentTarget;
		void action.run(step);
	};
	// A pressed button that is gone takes the keyboard's place with it: the plan's state gets it.
	useLayoutEffect(() => {
		if (pressed.current === null || pressed.current.isConnected) return;
		pressed.current = null;
		if (document.activeElement === document.body) state.current?.focus({ preventScroll: true });
	});
	const done = plan.steps.filter(({ status }) => status === "done").length;
	// The notes being written. A new plan starts them over, also under the same step id.
	const [drafts, setDrafts] = useState<Readonly<Record<string, string | undefined>>>({});
	const keyOf = ({ id }: Step) => `${plan.rev}:${id}`;
	const fold = useRef<HTMLButtonElement>(null);
	// The done steps are under one fold, but for those with a note that is being written or waits to be sent.
	const folded = plan.steps.filter(
		(step) => step.status === "done" && step.note === undefined && drafts[keyOf(step)] === undefined,
	);
	const outcome = plan.outcome && t(plan.steps.length === 0 ? "dropped" : "reviewed", plan.outcome);
	return (
		<Stack className={styles.plan} style={{ height: "100%" }}>
			<Stack
				gap="medium"
				style={{ alignSelf: "stretch", padding: PADDING, overflowY: "auto", flex: 1, minHeight: 0 }}
			>
				{/* The switch doesn't say when it was pressed: a press too soon is stopped before it. */}
				<div
					onClickCapture={(event) => {
						if (!opening(event)) return;
						event.preventDefault();
						event.stopPropagation();
					}}
					style={{ alignSelf: "stretch" }}
				>
					<RowList>
						<SwitchRow
							checked={plan.on}
							description={t("modeLine")}
							label={t("mode")}
							{...(steer && { onChange: (on: boolean) => void action.run((ctx) => steer.setMode({ on }, ctx)) })}
						/>
					</RowList>
				</div>
				{plan.until && (
					<Stack align="center" direction="row" gap="small">
						<Text>{t("goalMode", plan.until.task, plan.until.rounds)}</Text>
						{steer && (
							<Button
								hierarchy="secondary"
								onClick={(event) => {
									if (!opening(event)) void action.run((ctx) => steer.stopGoal({}, ctx));
								}}
							>
								{t("stopGoal")}
							</Button>
						)}
					</Stack>
				)}
				{outcome && <Text>{outcome}</Text>}
				{plan.steps.length === 0 ? (
					<Text>{t("empty")}</Text>
				) : (
					<>
						<Heading level={2} size={4}>
							{plan.goal}
						</Heading>
						<Text ref={state} role="status" tabIndex={-1}>
							{t("progress", t(PHASES[plan.phase]), done, plan.steps.length)}
						</Text>
						{folded.length > 0 && (
							<Button
								aria-expanded={open}
								hierarchy="tertiary"
								onClick={(event) => {
									if (!opening(event)) setOpen(!open);
								}}
								ref={fold}
							>
								<span className={styles.fold}>
									{t(folded.length < done ? "moreDone" : "stepsDone", folded.length)}
								</span>
							</Button>
						)}
						<ol style={{ margin: 0, paddingInlineStart: "1.5em" }}>
							{plan.steps.map((step, at) => (
								<StepItem
									closing={closing}
									draft={drafts[keyOf(step)]}
									hidden={!open && folded.includes(step)}
									key={keyOf(step)}
									number={at + 1}
									onDraft={(draft) => {
										setDrafts((now) => ({ ...now, [keyOf(step)]: draft }));
										if (draft === undefined) setClosed((now) => now + 1);
									}}
									onHidden={() => fold.current?.focus({ preventScroll: true })}
									steer={steer}
									step={step}
								/>
							))}
						</ol>
					</>
				)}
			</Stack>
			{/* Below what scrolls: a note's form that closes doesn't move them under the pointer. */}
			{steer && (noted || waiting || action.error !== undefined) && (
				<Stack align="stretch" gap="small" style={{ alignSelf: "stretch", padding: PADDING }}>
					<ErrorLine text={action.error} />
					<Stack direction="row" gap="small">
						{/* Each at its own end: neither ever takes the other's place. */}
						{waiting && (
							<Button
								onClick={(event) => {
									if (!unread(event)) press((ctx) => steer.approve({ rev: plan.rev }, ctx))(event);
								}}
								pending={action.pending}
							>
								{t("approve")}
							</Button>
						)}
						{noted && (
							<Button
								className={styles.notes}
								hierarchy="secondary"
								onClick={press((ctx) => steer.sendNotes({ rev: plan.rev }, ctx))}
								pending={action.pending}
							>
								{t("sendNotes")}
							</Button>
						)}
					</Stack>
				</Stack>
			)}
		</Stack>
	);
}

function StepItem({
	step,
	number,
	steer,
	closing,
	draft,
	hidden,
	onDraft,
	onHidden,
}: {
	readonly step: Step;
	readonly number: number;
	readonly steer: Steer | undefined;
	/** Whether a press comes too soon after a note's form closed, of this step or another. */
	readonly closing: (event: { readonly timeStamp: number }) => boolean;
	readonly draft: string | undefined;
	readonly hidden: boolean;
	readonly onDraft: (draft: string | undefined) => void;
	readonly onHidden: () => void;
}) {
	const { t } = useMessages(messages);
	const action = useAction(steer);
	const tooSoon = useTooSoon(String(draft === undefined));
	const closed = useRef(false);
	const close = () => {
		closed.current = true;
		onDraft(undefined);
	};
	/** The keyboard goes on from the button that comes back when a note's form closes. */
	const back = (button: HTMLElement | null) => {
		if (button === null || !closed.current) return;
		closed.current = false;
		if (document.activeElement === document.body) button.focus({ preventScroll: true });
	};
	const save = async (text: string) => {
		if (steer === undefined) return;
		const result = await action.run((ctx) => steer.note({ step: step.id, text }, ctx));
		if (result.kind === "done") close();
	};
	// Closing its note's form put the step under the fold.
	useLayoutEffect(() => {
		if (!hidden || !closed.current) return;
		closed.current = false;
		if (document.activeElement === document.body) onHidden();
	});
	if (hidden) return null;
	return (
		<li style={{ marginBlockEnd: "1em" }} value={number}>
			<Stack align="start" gap="xxSmall">
				<Text>
					<strong>{step.id}</strong> · {t(step.status)}
				</Text>
				<Text style={{ whiteSpace: "pre-wrap" }}>{step.task}</Text>
				{step.files && <Text>{t("files", step.files.join(", "))}</Text>}
				{step.verify?.map((check) => (
					<Text key={check}>{t("verify", check)}</Text>
				))}
				{step.replanIf?.map((finding) => (
					<Text key={finding}>{t("replanIf", finding)}</Text>
				))}
				{step.proof && <Text style={{ whiteSpace: "pre-wrap" }}>{t("proof", step.proof)}</Text>}
				{step.note && <Text style={{ whiteSpace: "pre-wrap" }}>{t("note", step.note)}</Text>}
				{steer &&
					(draft === undefined ? (
						<Button
							hierarchy="tertiary"
							onClick={(event) => {
								if (!tooSoon(event) && !closing(event)) onDraft(step.note ?? "");
							}}
							ref={back}
						>
							{t(step.note === undefined ? "addNote" : "editNote")}
						</Button>
					) : (
						<>
							<TextArea
								aria-label={t("noteOn", step.id)}
								autoFocus
								maxLength={2_000}
								onValueChange={onDraft}
								rows={3}
								value={draft}
							/>
							<Stack direction="row" gap="xSmall">
								<Button
									onClick={(event) => {
										if (!closing(event)) void save(draft);
									}}
									pending={action.pending}
								>
									{t("save")}
								</Button>
								<Button
									hierarchy="tertiary"
									onClick={(event) => {
										if (!closing(event)) close();
									}}
								>
									{t("cancel")}
								</Button>
							</Stack>
						</>
					))}
				<ErrorLine text={action.error} />
			</Stack>
		</li>
	);
}
