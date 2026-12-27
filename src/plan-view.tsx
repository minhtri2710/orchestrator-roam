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
import { useState } from "react";
import type { PlanKind } from "../contract.ts";
import { messages } from "../messages.ts";
import type { Step } from "./plan.ts";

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

export function PlanScreen({ held }: Props) {
	const { plan } = held.data;
	const steer = held.can.steer;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const done = plan.steps.filter(({ status }) => status === "done").length;
	const noted = plan.steps.some(({ note }) => note !== undefined);
	const waiting = plan.phase === "plan" && plan.steps.length > 0;
	const outcome = plan.outcome && t(plan.steps.length === 0 ? "dropped" : "reviewed", plan.outcome);
	return (
		<Stack style={{ height: "100%" }}>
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
						<Text role="status">{t("progress", t(PHASES[plan.phase]), done, plan.steps.length)}</Text>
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
				<Stack gap="small" style={{ padding: PADDING }}>
					<ErrorLine text={action.error} />
					<Stack direction="row" gap="small">
						{noted && (
							<Button
								hierarchy="secondary"
								onClick={() => action.run((ctx) => steer.sendNotes({ rev: plan.rev }, ctx))}
								pending={action.pending}
							>
								{t("sendNotes")}
							</Button>
						)}
						{waiting && (
							<Button
								onClick={() => action.run((ctx) => steer.approve({ rev: plan.rev }, ctx))}
								pending={action.pending}
							>
								{t("approve")}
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
	const save = async (text: string) => {
		if (steer === undefined) return;
		const result = await action.run((ctx) => steer.note({ step: step.id, text }, ctx));
		if (result.kind === "done") setDraft(undefined);
	};
	return (
		<li style={{ marginBlockEnd: "1em" }}>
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
						<Button hierarchy="tertiary" onClick={() => setDraft(step.note ?? "")}>
							{t(step.note === undefined ? "addNote" : "editNote")}
						</Button>
					) : (
						<>
							<TextArea
								aria-label={t("noteOn", step.id)}
								maxLength={2_000}
								onValueChange={setDraft}
								rows={3}
								value={draft}
							/>
							<Stack direction="row" gap="xSmall">
								<Button onClick={() => save(draft)} pending={action.pending}>
									{t("save")}
								</Button>
								<Button hierarchy="tertiary" onClick={() => setDraft(undefined)}>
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
