# Runner protocol: Types

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

## Types

Canonical wire type definitions live in code and executable validators rather than hand-copied prose:

- **Wire shapes & event unions:** `runner/src/protocol.ts` (`Provider`, `ProviderInfo`, `Account`, `Pool`, `ThreadSummary`, `EventBody`, `PERSISTED_TYPES`, `TRANSIENT_TYPES`, `Panel`, `Action`, `Hook`, `PatchInfo`, `Schedule`, `DesignReview`, `ReplyButton`, `Project`, `ProjectTask`, `Coordinator`, `Settings`, `RunnerUpdates`, `RemoteThreads`, `UsageStats`, `SlashCommand`, `ContextUsage`, `ThreadHighlights`, `PrView`, `ConnectorsStatus`).
- **Runtime wire validator:** `runner/test/helpers/protocol-check.ts`.
- **Exhaustive RPC, notification, event & error-code registry guard:** `runner/test/unit/rpc-registry.test.ts`.
- **Rust tolerant decoders & forward-tolerance tests:** `desktop/core/src/wire.rs`, `desktop/core/src/reducer/event.rs`, `desktop/core/tests/wire_recovery.rs`.
- **Cross-platform fixture cases:** `shared/cases/*.json`.
- **Convex mirror schema & validators:** `convex/schema.ts`, `runner/test/helpers/convex-validate.ts`.

**Provider capability discovery.** Clients inspect `hello.providers` (`ProviderInfo[]`) rather than hardcoding provider IDs (`claude`, `codex`, `cursor`, `opencode`, `grok`, `antigravity`), so unknown providers still render under the right menus and capability gates (`effort`, `autoMode`, `rewind`, `smallJobs`, `usageReadings`). When talking to an older runner that omits `hello.providers`, clients fall back to built-in Claude and Codex metadata and grant unknown providers no capabilities.
