# Changelog

All notable changes to homeactions are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.12] - 2026-12-27

### Added
- **Git object cache:** the optional profile field `gitCache` (default `false`) keeps the repository's git objects between jobs. The workspace is still wiped after every job, but a checkout with history (`fetch-depth: 0`) no longer downloads the whole repository each time: the job-completed hook copies what the job fetched into a bare repository under the cache directory, and the job-started hook makes the next empty workspace borrow it, so `actions/checkout` fetches only what is new. The hooks never use the network and never copy from a shallow or partial clone, and a cache that fails its connectivity check is deleted before a job can use it. Like the package store, a job can poison the cache for the next job (see the threat model), which is why it is off unless you ask. It applies to `actions/checkout` on the workspace root over HTTPS with `clean` left on; any other checkout runs as before. Set the field, re-render and reinstall the kit (`provision.sh install`).

## [0.1.11] - 2026-12-18

### Added
- **Overflow runner:** the optional profile field `workflows.overflow` (`sharedLabels`, `jobs`) lets the listed jobs also run on a second self-hosted runner that homeactions does not install, for example an on-demand cloud machine that starts when jobs queue. Those jobs use a second switch expression whose labels are only `self-hosted` plus the shared tenant labels; every other job keeps the host's full label set. The generated placement test checks both expressions and that every overflow job exists, and the runbook gets an "Overflow runner" section. Without the field nothing changes.

### Changed
- **Specifics scanner:** the repository no longer ships a term list, not even as hashes (short terms can be recovered from hashes). Put your own terms, one per line, in `.denylist.local` (gitignored), or pass them in the `HOMEACTIONS_DENYLIST` environment variable (comma or newline separated, for a CI secret). The pattern checks (private addresses, emails, token shapes) are unchanged.

## [0.1.10] - 2026-12-13

### Fixed
- **macOS install:** the CI user's primary group is now set explicitly. On macOS 27 `sysadminctl -addUser` ignored `-GID` and put the account in `staff` (gid 20), so the identity check "primary group is the tenant group" failed, and on a re-run nothing repaired it because the user step is skipped for an existing account. `provision.sh install` now sets `PrimaryGroupID` with `dscl` whenever it is not the tenant gid, before the home directory is created and chowned, so a fresh install gets the right group and an existing account is repaired. Re-render and reinstall the kit (`provision.sh install`) after upgrading.

## [0.1.9] - 2026-12-09

### Changed
- **Job-start network probe:** a single connect no longer refuses the job. Jobs were being refused this way with the network rules loaded, and passed when re-run; the cause is not known. A probe target that connects is now tried 3 more times, 2 s apart, and the job is refused only if it connects every time. Otherwise the job starts with a warning that names the target. That warning means a connection got through a rule meant to block it, so don't treat the network rules as airtight. Re-render and reinstall the kit (`provision.sh`) after upgrading.

## [0.1.8] - 2026-12-05

### Fixed
- **Maintenance skipped itself:** run by the runner's own maintenance workflow, `maintenance.sh` counted that job's own `Runner.Worker` as "a job is running", so it always skipped and pruned nothing. It now leaves out any worker that is an ancestor of the script; another running job still makes it skip. Re-render and reinstall the kit (`provision.sh`) after upgrading.

## [0.1.7] - 2026-11-13

### Fixed
- **macOS network rules:** the CI user's connections to its own loopback listeners no longer hang at random. The pass rule for connections to a tenant port kept state, and a pf state on the loopback interface sees every packet twice, so its sequence tracking could drop one silently: bursts of Postgres connections timed out and browser requests to the tenant's own dev server stalled. Both loopback pass rules are now stateless; they match on the CI user and the tenant ports only, as before. Re-run `provision.sh firewall` after upgrading.

## [0.1.6] - 2026-11-12

### Fixed
- `provision.sh verify` (and the register check) no longer stop silently after "runner loaded": the listener lookup piped `ps` into an awk that exited early, and under `set -euo pipefail` the resulting SIGPIPE aborted the script before the firewall checks. Found on the first real install.

## [0.1.5] - 2026-11-12

### Fixed
- **macOS network rules:** the CI user can reach its own loopback listeners again. The pass rule for a listener's replies was stateful, and a stateful pf rule only matches the opening SYN, so every reply was blocked and per-job Postgres (or a dev server) timed out. The reply rule is now stateless. Re-run `provision.sh firewall` after upgrading.

### Added
- The smoke probes test that the CI user can connect to its own listener on a tenant port.

## [0.1.4] - 2026-11-12

### Fixed
- **macOS isolation:** every `isolation.forbiddenReadPaths` directory under `/Users` now gets the CI user's deny-ACE (added by `install`, removed by `uninstall`, checked by `verify`), not only the other admins' homes. macOS computes every local account into the `staff` group, so another user's 750 home owned by group staff was readable by the CI user. The job hook refused to run in that state, so no job ever ran with the gap open.
- The macOS job hook no longer forbids membership of `staff` (it cannot be avoided on macOS); the deny-ACEs and the forbidden-read check carry that protection.
- macOS `provision.sh verify` no longer warns that a hidden CI user "is not hidden" (`dscl` prints native attributes with a `dsAttrTypeNative:` prefix).
- The macOS provisioner and uninstaller start the CI user's commands from `/`, so the install no longer prints `getcwd: Permission denied` once the owner's kit folder is closed to that user.
- Runbook wording: the uninstaller is run as yourself (it calls `sudo`), not with `sudo bash`.

## [0.1.3] - 2026-11-12

### Fixed
- Kit workflows (smoke, hosted-cron watchdog) check out with `persist-credentials: false`, so the job token never stays in the workspace's `.git/config` on the user's machine.
- The smoke workflow chooses its Node/Python setup steps at render time instead of a runtime `fromJSON(...)` lookup that actionlint reports as a type error. Found on the first real tenant.

## [0.1.2] - 2026-11-12

### Fixed
- The generated placement test treats a cache gated inside its own `cache:` expression (`${{ runner.environment == 'github-hosted' && 'pnpm' || '' }}`) as hosted-only, like the audit's C4 already did. Found on the first real tenant.

### Changed
- Rendered Markdown files (the runbook and the watchdog guide) now carry the "rendered by" header as an HTML comment, so every rendered file whose format allows a comment says where it came from.

## [0.1.1] - 2026-11-12

### Fixed
- Audit C7: when one long unsharded test job is found, the summary also credits the jobs that are already sharded, so the user is not told to shard what they already split. Found on the first real production audit.

## [0.1.0] - 2026-11-12

First public beta. Unproven until the first production install passes.

### Added
- The `homeactions` Agent Skill with modes `audit`, `setup`, `doctor`, `upgrade` and `uninstall`, portable across agents (`npx skills add homeactions-ci/homeactions`) and packaged as a Claude Code plugin and marketplace.
- A read-only GitHub Actions cost audit: catalogue C1–C10 (code), B1–B6 (budget), I1–I3 (infrastructure), `gh api` GET calls only, degraded data labelled, prices fetched or asked at audit time with their date.
- The interview (12 topics, read-only probes for "I don't know"), the plan summary with an explicit yes before anything is written, and the owner checklist.
- The kit: one validated profile rendered deterministically into owner scripts (`provision.sh`, `uninstall.sh`, `--dry-run`, idempotent, checksum-verified), root-owned job hooks, per-user network rules, per-job Postgres/Redis, maintenance, smoke and watchdog workflows. macOS primary, Linux beta.
- The Claude Code PreToolUse guard that denies privileged commands (also inside `ssh`, `sh -c`, `env`, `xargs`, heredocs) and tells the agent to hand them to the owner.
- Claude Code shortcuts `/homeactions:setup`, `/homeactions:doctor`, `/homeactions:audit`, `/homeactions:uninstall`.
- `claude plugin eval` cases for interview-first, never-sudo, measure-don't-assume, read-only doctor, no tokens in chat, the audit-only path and the public-fork refusal.
