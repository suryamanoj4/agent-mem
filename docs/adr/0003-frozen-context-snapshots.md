# ADR 0003: Frozen context snapshots

## Status

Accepted.

## Context

Injecting memory on every model dispatch is simple, but it changes the prompt
prefix whenever another agent writes memory. That breaks prefix caching and makes
agent behavior unstable mid-session.

## Decision

Render a bounded memory snapshot once per `(host_session_id, agent)` and reuse it
for the session. Tool responses expose live memory state. An explicit refresh
command creates a new snapshot. Compaction receives a durable digest as a backup.

## Consequences

- Stable prompt prefixes and predictable behavior.
- Mid-session memory changes do not affect the current prompt until refresh or a
  new session.
- The user needs a clear refresh path.
- A `live` mode remains available as an opt-in for users who prefer freshness.
