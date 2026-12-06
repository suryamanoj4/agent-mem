# ADR 0001: Host-agnostic core with thin adapters

## Status

Accepted.

## Context

The previous implementation was MCP-first and Go-specific. MCP is a useful
transport, but it cannot observe session lifecycle, intercept edits, inject
context, or resolve actor identity without host support.

A single host-specific plugin would make the same mistake in a different form.

## Decision

Build a host-agnostic TypeScript core containing the domain, application services,
ports, and storage adapters. Host integrations are thin adapters.

The first adapter is OpenCode. A generic CLI adapter follows. Other harnesses can
be supported without changing the core.

## Consequences

- The core can be tested without a host.
- Host-specific behavior stays at the edges.
- A universal binary is not possible; portability comes from adapters.
- MCP is not required in v1 and can return later as an optional adapter.
