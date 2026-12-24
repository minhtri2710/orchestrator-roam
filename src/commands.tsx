// `/plan`, `/goal` and `/grill-me` in the composer: a pick writes the request into the message, to be finished and sent.
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { composerPart, type TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect } from "react";
import { messages } from "../messages.ts";
import { orchestratorPlugin } from "../plugin.ts";

const COMMANDS = [
	{ key: "plan", hint: "planHint", insert: "planInsert" },
	{ key: "goal", hint: "goalHint", insert: "goalInsert" },
	{ key: "grill-me", hint: "grillHint", insert: "grillInsert" },
] as const;

export function commandCompletion(self: FacetSelf): void {
	composerPart(self, {
		slot: "suggestions",
		part: orchestratorPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("commands"), source: CommandSource },
	});
}

export function CommandSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	useEffect(() => {
		const items = COMMANDS.filter(({ key }) => key.startsWith(query.toLowerCase())).map(({ key, hint, insert }) => ({
			key,
			label: key,
			hint: t(hint),
			score: 100,
			insert: t(insert),
		}));
		report({ query, done: true, items });
	}, [query, report, t]);
	return null;
}
