// Pi Roam is linked here, so its page test kit looks for this package's test libraries in its own folder.
import { registerHooks } from "node:module";

registerHooks({
	resolve: (name, context, next) =>
		next(name, /^(@testing-library\/|jsdom$)/.test(name) ? { ...context, parentURL: import.meta.url } : context),
});
await import("@earendil-works/pi-roam/v1/testing/page");
