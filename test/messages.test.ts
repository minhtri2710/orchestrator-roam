// Every text is in Vietnamese too, and shows the same values as the English one.
import assert from "node:assert/strict";
import { it } from "node:test";
import { messages } from "../messages.ts";

type Text = string | ((...args: (string | number)[]) => string);

it("has every text in Vietnamese, with the same values", () => {
	const [en, vi] = ["en", "vi"].map(
		(locale) => messages.translations.find((one) => one.locale === locale)!.messages as Record<string, Text>,
	);
	assert.deepEqual(Object.keys(vi!), Object.keys(en!));
	for (const [key, text] of Object.entries(en!)) {
		const other = vi![key]!;
		assert.equal(typeof other, typeof text, key);
		if (typeof other === "string" || typeof text === "string") continue;
		const values = Array.from({ length: text.length }, (_, at) => 7001 + at);
		for (const value of values)
			for (const says of [text(...values), other(...values)]) assert.ok(says.includes(String(value)), key);
	}
});
