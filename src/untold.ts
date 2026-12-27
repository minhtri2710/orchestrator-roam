// The approvals no agent is known to have heard of yet. One is put here before it is saved and dropped once it was told,
// so a server that stops in between tells it when it starts again. Server code only: it checks no caller.
import {
	type FacetHost,
	int,
	map,
	method,
	obj,
	PersonId,
	type PiRoamPrincipal,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { orchestratorPlugin } from "../plugin.ts";

const Approval = obj({
	plan: str(),
	workspace: WorkspaceId,
	rev: int(),
	/** Who approved: the agent hears it as theirs. */
	person: PersonId,
	name: str(),
});
export type Approval = Static<typeof Approval>;

const Stored = orchestratorPlugin.document("untold", {
	version: 1,
	schema: obj({ approvals: map(Approval) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ approvals: {} }),
});

/** By step, the notes an approval is told with. Not in the approval: a version from before would not load that. */
const Notes = map(str());
export type Notes = Static<typeof Notes>;
const StoredNotes = orchestratorPlugin.document("untold-notes", {
	version: 1,
	schema: obj({ approvals: map(obj({ plan: str(), notes: Notes })) }),
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ approvals: {} }),
});

export const Untold = orchestratorPlugin.local("untold-store", {
	version: 1,
	params: {},
	members: {
		/** By the request id each is told with. */
		approvals: map(Approval),
		/** By the same id. */
		notes: map(obj({ plan: str(), notes: Notes })),
		put: method(obj({ id: str(), approval: Approval, notes: Notes })),
		drop: method(obj({ id: str() })),
	},
});

export function serveUntold(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Untold, (_params, self) => {
		const stored = self.document(Stored);
		const noted = self.document(StoredNotes);
		return {
			approvals: self.derive([stored], ([{ approvals }]) => approvals),
			notes: self.derive([noted], ([{ approvals }]) => approvals),
			put: async ({ id, approval, notes }, ctx) => {
				// First: an approval is never there without its notes.
				await noted.change((draft) => {
					for (const [other, { plan }] of Object.entries(draft.approvals))
						if (plan === approval.plan) delete draft.approvals[other];
					draft.approvals[id] = { plan: approval.plan, notes };
				}, ctx);
				await stored.change((draft) => {
					// One left of an approval that was never saved must not pass for this one.
					for (const [other, { plan }] of Object.entries(draft.approvals))
						if (plan === approval.plan) delete draft.approvals[other];
					draft.approvals[id] = approval;
				}, ctx);
				return null;
			},
			drop: async ({ id }, ctx) => {
				await stored.change((draft) => {
					delete draft.approvals[id];
				}, ctx);
				await noted.change((draft) => {
					delete draft.approvals[id];
				}, ctx);
				return null;
			},
		};
	});
}
