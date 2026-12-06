# ADR 0002: Fresh TypeScript rewrite

## Status

Accepted.

## Context

The existing Go implementation proved the decision-store domain, but the target
architecture is a host-embedded memory system with lifecycle hooks, approval
flows, skills, and frozen context snapshots.

Maintaining parallel Go and TypeScript implementations would introduce dual
writers, schema drift, and a larger migration surface.

## Decision

Start fresh in embedded TypeScript. Remove the Go code and MCP surface from the
primary implementation.

SQLite remains the storage format. A one-time importer can preserve legacy
decision data if needed.

## Consequences

- One implementation and one schema owner.
- Direct access to host hooks and embedded SQLite drivers.
- The legacy public history is intentionally discarded from the new repository.
- Go/MCP compatibility, if required later, is an adapter rather than the core.
