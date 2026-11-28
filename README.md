# ShipCheck — Release Readiness & Dependency Radar for Jira

**Codegeist 2026 entry** · Category: **Apps for Software Teams** · Bonus: **Best Agents (Rovo)**

ShipCheck answers the question every team asks before a release: *are we actually ready to ship?*
It reads live Jira data and computes a rules-based readiness score — no LLM, no paid
services, no guesses. It shows what is blocked, by whom, how deep the blocker chain runs,
who is overloaded, what went stale, and a standup digest of the last 24 hours.

## What it does

- **Release readiness score (0–100)** per project / fix version, with a band
  (On track / At risk / Off track) and plain-language reasons.
- **Dependency radar**: blocker chains walked to their root blocker, with cycle detection
  (A blocks B blocks A can never clear on its own).
- **Workload**: open issues and story points per assignee, flagging overload
  (> 5 open issues or > 20 points).
- **Stale work**: open issues untouched for 7+ days.
- **Standup digest**: completed / in-progress / blocked in the last 24 hours.
- **Issue panel**: risk flags on any Jira issue — blockers, dependents, overdue, stale.
- **ShipCheck Agent (Rovo)**: ask "Is our release ready to ship?", "What is blocking
  this release?", "Who is overloaded?" — answered from live Jira data via three
  read-only `GET` actions. No writes, no LLM calls from the app itself.

## Tech

- Atlassian Forge, UI Kit 2 (`@forge/react`), runtime `nodejs24.x`
- Modules: `jira:projectPage`, `jira:issuePanel`, `rovo:agent` + 3 `action` modules
- Scopes: `read:jira-work`, `read:jira-user` (read-only)
- Zero paid services. Zero external APIs. Story points read from `customfield_10016`
  (standard on Jira Software sites; treated as missing elsewhere).

## Setup

```bash
npm install -g @forge/cli   # requires Node 22.23.4+ or 24.22.1+
forge login                 # Atlassian account + API token with Forge scopes
forge register              # assigns the real app id (manifest holds a placeholder ARI)
forge deploy
forge install --demo-site   # or: forge install  (pick your dev site)
forge tunnel                # hot reload while developing
npm test                    # 9 unit tests for the analysis logic (no Forge runtime needed)
```

The demo site (`forge install --demo-site`) comes with seeded Jira data, so the
dashboard works immediately — pick the seeded project and watch the score move as
issues are completed or blocked.

## Project layout

```
manifest.yml                  Forge modules, Rovo agent + actions, scopes
src/index.js                  UI Kit resolver + Rovo action handlers
src/lib/analyze.js            Pure analysis logic (readiness, chains, stale, workload, digest)
src/lib/jira.js               Jira REST access via @forge/api (asUser)
src/frontend/index.jsx        Project page dashboard
src/frontend/issue-panel.jsx  Per-issue risk panel
test/analyze.test.js          Unit tests (node --test)
```

## Verification status (2026-11-28)

- `npm test`: **9/9 pass**
- `manifest.yml` validated against `@forge/manifest` JSON schema: **0 errors**
- Backend + both frontends bundle cleanly with esbuild (syntax + import check)
- ⏳ Not yet run live: `forge deploy` / `forge install` / `forge tunnel` need
  `forge login` (Atlassian account + API token) — blocked on browser login, see below.

## Status / known blockers

- The app id in `manifest.yml` is a placeholder ARI; `forge register` replaces it.
- Live testing on a dev site is pending the Atlassian account login, which requires
  a browser step (create account at id.atlassian.com, create a Forge-scoped API
  token, run `forge login`). A subagent cannot do the browser step.

## License

MIT — see `LICENSE` (to be added on publish).
