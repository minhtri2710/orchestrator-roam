import {
	ErrorLine,
	RowHeading,
	RowList,
	RowNote,
	SwitchRow,
	type ThingSettingsProps,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { ModelPicker, useSessionModels } from "@earendil-works/pi-roam/v1/web/providers";
import type { SettingsKind } from "../contract.ts";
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
					onChange={set && ((model) => set({ executor: model }))}
					onNone={set && (() => set({ executor: null }))}
					value={executor}
					variant="rows"
				/>
			</RowList>
			<ErrorLine text={action.error} />
		</>
	);
}
