# Agent Guidelines

Bundle-specific rules for `@miorin/dsh-session-sounds`, supplementing the enclosing workspace `AGENTS.md`,
`AGENTS.local.md`, `plugins/AGENTS.md`, and `.agents/skills/`.

## Documentation and locales

- Read [DESIGN.md](DESIGN.md) before changing product behavior, and index implementation notes
  and verification records in [docs/README.md](docs/README.md).
- Write design and development documents in Chinese.

## Build, check, and format

- On checkout and after changing source or upgrading DSH, build and check as described
  in [docs/README.md](docs/README.md).
  Run `pnpm test`, `pnpm run check`, and `pnpm pack --dry-run --json` to verify.
- Tests must cover the four reminder scenarios, request passthrough, merging and cleaning up sounds,
  and validation of settings and audio files.
- After a DSH upgrade, also check the event hookup, settings panel, and desktop audio output.
