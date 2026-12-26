import {
	ErrorLine,
	PickRow,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import { LEVELS, levelOf, type SettingsKind } from "../contract.ts";
import { messages } from "../messages.ts";

export const SETTINGS_READ = ["settings"] as const;

export function SettingsPart({
	workspace,
	held,
	readOnly,
}: ThingSettingsProps<typeof SettingsKind, typeof SETTINGS_READ>) {
	const { auto, executor } = held.data.settings;
	const edit = readOnly ? undefined : held.can.edit;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const level = levelOf(executor);
	const model = executor !== null && "level" in executor ? null : executor;
	const levels = [
		{ value: "", label: t("levelNone") },
		...LEVELS.map((value) => ({ value: value as string, label: t(`level_${value}`) })),
	];
	const models = useSessionModels(workspace, "new");
	const set =
		edit &&
		((next: Parameters<typeof edit.set>[0]) => {
			void action.overlap((ctx) => edit.set(next, ctx));
		});
	return (
		<>
			<RowList>
				<SwitchRow
					checked={auto}
					description={t("autoLine")}
					label={t("auto")}
					{...(set && { onChange: (on: boolean) => set({ auto: on }) })}
				/>
			</RowList>
			<RowHeading>{t("executor")}</RowHeading>
			<RowNote>{t("executorNote")}</RowNote>
			<RowList>
				<ModelPicker
					models={models.kind === "ready" ? models.rows : undefined}
					onChange={set && ((next) => set({ executor: next }))}
					onNone={set && (() => set({ executor: null }))}
					value={model}
					variant="rows"
				/>
				{set === undefined ? (
					<ValueRow label={t("level")} value={level === undefined ? t("levelNone") : t(`level_${level}`)} />
				) : (
					<PickRow
						description={t("levelNote")}
						label={t("level")}
						onPick={(picked) => {
							const next = LEVELS.find((one) => one === picked);
							if (next !== undefined) set({ executor: { level: next } });
							else if (level !== undefined) set({ executor: null });
						}}
						options={levels}
						presentation="dropdown"
						value={level ?? ""}
					/>
				)}
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
