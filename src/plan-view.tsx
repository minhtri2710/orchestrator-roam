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
	const tooSoon = useTooSoon(`${plan.rev} ${noted} ${waiting}`);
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
	const outcome = plan.outcome && t(plan.steps.length === 0 ? "dropped" : "reviewed", plan.outcome);
	return (
		<Stack className={styles.plan} style={{ height: "100%" }}>
			<Stack gap="medium" style={{ padding: PADDING, overflowY: "auto", flex: 1, minHeight: 0 }}>
				<RowList>
					<SwitchRow
						checked={plan.on}
						description={t("modeLine")}
						label={t("mode")}
						{...(steer && { onChange: (on: boolean) => void action.run((ctx) => steer.setMode({ on }, ctx)) })}
					/>
				</RowList>
				{plan.until && (
					<Stack align="center" direction="row" gap="small">
						<Text>{t("goalMode", plan.until.task, plan.until.rounds)}</Text>
						{steer && (
							<Button hierarchy="secondary" onClick={() => action.run((ctx) => steer.stopGoal({}, ctx))}>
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
						<ol style={{ margin: 0, paddingInlineStart: "1.5em" }}>
							{plan.steps.map((step) => (
								// A new plan starts its notes over, also under the same step id.
								<StepItem key={`${plan.rev}:${step.id}`} steer={steer} step={step} />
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
							<Button onClick={press((ctx) => steer.approve({ rev: plan.rev }, ctx))} pending={action.pending}>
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

function StepItem({ step, steer }: { readonly step: Step; readonly steer: Steer | undefined }) {
	const { t } = useMessages(messages);
	const action = useAction(steer);
	const [draft, setDraft] = useState<string>();
	const [open, setOpen] = useState(false);
	// A done step is one line, unless a note on it is being written or waits to be sent.
	const foldable = step.status === "done" && draft === undefined && step.note === undefined;
	const tooSoon = useTooSoon(`${foldable} ${draft === undefined}`);
	const closed = useRef(false);
	const close = () => {
		closed.current = true;
		setDraft(undefined);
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
	const title = (
		<>
			<strong>{step.id}</strong> · {t(step.status)}
		</>
	);
	const fold = (
		<Button
			aria-expanded={open}
			density="compact"
			hierarchy="tertiary"
			onClick={(event) => {
				if (!tooSoon(event)) setOpen(!open);
			}}
			ref={back}
		>
			<span>{title}</span>
		</Button>
	);
	if (foldable && !open) return <li>{fold}</li>;
	return (
		<li style={{ marginBlockEnd: "1em" }}>
			<Stack align="start" gap="xxSmall">
				{foldable ? fold : <Text>{title}</Text>}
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
								if (!tooSoon(event)) setDraft(step.note ?? "");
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
								onValueChange={setDraft}
								rows={3}
								value={draft}
							/>
							<Stack direction="row" gap="xSmall">
								<Button onClick={() => save(draft)} pending={action.pending}>
									{t("save")}
								</Button>
								<Button hierarchy="tertiary" onClick={close}>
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
