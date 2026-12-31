# Agent Guidelines for Castaway

## Build/Lint/Test Commands

The app uses mise for task management. Available tasks:

- **Root level** (`mise tasks ls` in repo root):
  - `ci`: Run all monorepo CI tasks (runs `mise run //apps/...:ci`)

- **Apps level** (`mise tasks ls` in `./apps`):
  - `ci`: Run all monorepo CI tasks

- **CLI app level** (`mise tasks ls` in `./apps/cli`):
  - `lint`: Run golangci-lint
  - `test`: Run tests (depends on lint)
  - `run`: Run the app (depends on lint)
  - `clean`: Remove bin directory
  - `build`: Build the app (depends on clean)
  - `ci`: Run lint, test, build for CI

## Change Rules

- ALWAYS ensure the app lints, tests, builds, and runs before committing or PRing
- Commit complete thoughts frequently; this repo squash merges PRs, so prefer smaller committed checkpoints over large uncommitted changesets
- Regression and integration tests may be changed or removed only after the advisor reviews the change and confirms it doesn't regress gameplay or scoring behavior; mention each such change to the user

## Documentation Rules

- Keep repository and app docs aligned with `docs/documentation-standards.md`
- Each app should keep `README.md`, `CHANGELOG.md`, `functional-requirements.md`, `non-functional-requirements.md`, `production-readiness-checklist.md`, and `plans/` present and in sync
- Plan documents should be well-named and carry a status of `planning`, `in-progress`, or `done`

## Roles

Follow the `least-access` skill. `mise` tasks in agent shells read the `castaway` vault (Discord, Cloudflare tunnel, bot API
token) through 1Password Connect, read-only and with no prompt. Those are production credentials: use them only through
tasks, never print them. If a task fails with a 1Password "connection refused", Connect is down: tell Bryan.
The apps' read-write database passwords are not in that vault.

| Role | Can | How |
|---|---|---|
| castaway-operator | read the cluster (k3s view), read prod data | `~/.kube/config` is read-only; prod DB reads use `castaway_web_ro` / `castaway_discord_bot_ro` (passwords in the `homelab` vault, through infra's `fnox.toml`) |
| castaway-developer | operator + deploy | git push; Argo CD syncs. No direct DB writes — missing capabilities go to an admin CLI request |
| castaway-admin | changing secrets or loading them into the cluster, migrations by hand, DB writes | Bryan only: print the exact command and wait |
