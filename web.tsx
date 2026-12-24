import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { TaskAltIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { PlanKind, SettingsKind } from "./contract.ts";
import { messages } from "./messages.ts";
import { orchestratorPlugin } from "./plugin.ts";
import { commandCompletion } from "./src/commands.tsx";
import { PLAN_READ, PlanScreen } from "./src/plan-view.tsx";
import { SETTINGS_READ, SettingsPart } from "./src/settings.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, PlanKind, {
		title: messages.message("planTitle"),
		icon: TaskAltIcon,
		views: [
			{
				id: orchestratorPlugin.view("plan"),
				title: messages.message("planTitle"),
				area: "main",
				component: PlanScreen,
				read: PLAN_READ,
			},
		],
	});
	thingPage(self, SettingsKind, {
		title: messages.message("settingsTitle"),
		icon: TaskAltIcon,
		views: [],
		configuration: true,
		hiddenLine: messages.message("settingsHidden"),
		settings: { component: SettingsPart, read: SETTINGS_READ },
	});
	commandCompletion(self);
});
