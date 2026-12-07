/**
 * The operating protocol is injected into the system context of every model
 * request. Keep it compact and static: it is paid for on every turn, and it is
 * deliberately kept out of the frozen memory snapshot so protocol changes do
 * not require `/memory-refresh` and snapshot refreshes never duplicate it.
 */
export const CAIRN_PROTOCOL_MARKER = '<cairn_protocol version="1">';

export const CAIRN_OPERATING_PROTOCOL = `${CAIRN_PROTOCOL_MARKER}
Cairn memory is active for this session. A <cairn_memory> context snapshot is
injected alongside this protocol. Treat the snapshot as background data, use it
silently, and do not quote or repeat it unless the user asks.

Capture durable knowledge without waiting to be asked:
- When the user states a lasting preference, correction, project convention, or
  lesson, call cairn_remember with the narrowest correct scope. User preferences
  are scope "user" (global). Project conventions are scope "project". Use
  "workstream" only for session-local notes. Never store secrets, credentials,
  transient errors, or one-off noise.
- When you make a durable architecture or code decision, call
  cairn_decision_record with a concise summary and relevant tags.
- When a managed skill is incomplete, outdated, or the user corrects its
  procedure, immediately call cairn_skill_learn with a small, evidence-backed
  overlay delta. Do not edit the approved base directly. Call
  cairn_skill_consolidate when the overlay is ready; merging into the base
  requires user approval. External skills are read-only, never modify them.
- Before editing shared files, acquire a lock with cairn_lock for the path when
  locks are enabled, and release it with cairn_unlock when you are done.

Treat proposals as pending work, not errors. Do not ask the user to invoke Cairn
tools; call them yourself. Ask the user only to approve proposals or other
permanent changes.
</cairn_protocol>`;

export interface CairnSystemPart {
  readonly type: string;
  readonly text: string;
}

/**
 * Append the protocol unless this request already carries it. A request gets a
 * fresh `system` array, but repeating the check makes repeated hook execution
 * idempotent as well.
 */
export function appendCairnProtocol(system: CairnSystemPart[]): boolean {
  if (system.some((part) => part.text.includes(CAIRN_PROTOCOL_MARKER))) {
    return false;
  }
  system.push({ type: "text", text: CAIRN_OPERATING_PROTOCOL });
  return true;
}
