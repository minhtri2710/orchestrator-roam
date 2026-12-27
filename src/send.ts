// A person's approval or notes, delivered to the main agent of the plan's session as that person's message.
import {
	BACKGROUND_CONTEXT,
	type Ctx,
	forbidden,
	type Host,
	invalid,
	isChordError,
	type KindName,
	type PersonId,
	type PiRoamPrincipal,
	sessionOf,
	until,
	uuidv7,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerKey, SessionAccess } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import type { PlanId } from "../contract.ts";
import { messages } from "../messages.ts";

type Target = {
	readonly host: Pick<Host<PiRoamPrincipal>, "root">;
	readonly workspace: WorkspaceId;
	readonly thing: PlanId;
	readonly given: Watchable<Readonly<Record<string, { readonly depth: number }>>>;
	readonly place: Watchable<KindName | null>;
};

/** Checks that the caller may send to the plan's session, and answers the send. */
export async function sessionSend({ host, workspace, thing, given, place }: Target, ctx: Ctx<PiRoamPrincipal>) {
	const principal = ctx.principal;
	if (principal?.kind !== "person") throw forbidden("orchestrator: only a person sends notes or approves");
	const depth = (await until(given, () => true, ctx))[thing]?.depth;
	if (depth !== 0 || (await until(place, () => true, ctx)) !== SessionWorkspace.name)
		throw invalid("args", "orchestrator: this plan lives in no session", { message: messages.message("noSession") });
	const session = sessionOf(workspace);
	const access = await ctx.get(SessionAccess, { session, callerKey: callerKey(principal) });
	const answer = await until(access.answer, (now) => now !== undefined, ctx);
	if (answer?.ticks.includes("send") !== true)
		throw forbidden("orchestrator: you may not send to this session's agent", {
			message: messages.message("mayNotSend"),
		});
	const by = { person: principal.person, name: principal.name };
	const send = async (text: string, requestId: string = uuidv7()) => {
		// Not on the caller's context: one who leaves meanwhile can't tell whether it was heard.
		const sent = () => host.root((root) => sendAs(by, workspace, requestId, text, root), BACKGROUND_CONTEXT);
		return sent().catch((error) => {
			// Nor does a link that dropped tell. Sent again, a message that was heard is dropped as a repeat.
			if (isChordError(error) && error.code === "unavailable") return sent();
			throw error;
		});
	};
	return { by, send };
}

/** Sends `text` to the agent of session `workspace` as the message of `by`; a repeat of `requestId` is dropped. */
export const sendAs = async (
	by: { readonly person: PersonId; readonly name: string },
	workspace: WorkspaceId,
	requestId: string,
	text: string,
	root: Ctx<PiRoamPrincipal>,
) =>
	(await root.get(SessionControl, { session: sessionOf(workspace) })).send(
		{ text, author: { kind: "person", ...by }, requestId, whenBusy: "followUp" },
		root,
	);
