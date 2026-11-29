# ShipCheck — Release Readiness & Dependency Radar for Jira

**Codegeist 2026 entry** · Category: **Apps for Software Teams** · Bonuses: **Best Agents (Rovo)** + **Best apps with Teamwork Graph integration**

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
- **Release context (Teamwork Graph)**: for the selected project, shows the
  owning team, its members, linked Confluence spaces (the release's
  documentation home) and other projects the team owns, plus — for the top
  blocked issues — linked goals, deployments and pull requests. If an owning
  team is found but has no linked Confluence space, the readiness score loses
  5 points with an explicit reason. All graph reads are read-only curated
  queries; a site without graph data (or without the graph scopes granted)
  simply shows honest "not found" states and the score is unaffected.
- **ShipCheck Agent (Rovo)**: ask "Is our release ready to ship?", "What is blocking
  this release?", "Who is overloaded?" — answered from live Jira data via three
  read-only `GET` actions. No writes, no LLM calls from the app itself. The
  readiness action also reports the owning team and whether release
  documentation is linked.

## Tech

- Atlassian Forge, UI Kit 2 (`@forge/react`), runtime `nodejs24.x`
- Modules: `jira:projectPage`, `jira:issuePanel`, `rovo:agent` + 3 `action` modules
- Scopes: `read:jira-work`, `read:jira-user` (read-only) + Teamwork Graph
  read-only scopes (`read:graph:project:jira`, `read:graph:issue:jira`,
  `read:graph:team:atlassian`, `read:graph:space:confluence`,
  `read:graph:user:atlassian`, `read:graph:goal:atlassian`,
  `read:graph:deployment:external`, `read:graph:pull-request:external`)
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
npm test                    # 26 unit tests for the analysis + graph logic (no Forge runtime needed)
```

The demo site (`forge install --demo-site`) comes with seeded Jira data, so the
dashboard works immediately — pick the seeded project and watch the score move as
issues are completed or blocked. The Teamwork Graph section shows whatever the
graph returns for that site: owning team, linked Confluence spaces, goals,
deployments and pull requests — or honest "not found" states when the site has
no graph data.

## Project layout

```
manifest.yml                  Forge modules, Rovo agent + actions, scopes
src/index.js                  UI Kit resolver + Rovo action handlers
src/lib/analyze.js            Pure analysis logic (readiness, chains, stale, workload, digest)
src/lib/graph.js              Teamwork Graph access (curated queries, ARIs, result parsing)
src/lib/jira.js               Jira REST access via @forge/api (asUser)
src/frontend/index.jsx        Project page dashboard
src/frontend/issue-panel.jsx  Per-issue risk panel
test/analyze.test.js          Unit tests for the analysis logic (node --test)
test/graph.test.js            Unit tests for the Teamwork Graph logic (node --test)
```

## Verification status (2026-11-29)

- `npm test`: **26/26 pass** (9 analysis + 17 Teamwork Graph)
- `forge lint`: **0 errors, 0 warnings** (1 approval: scope change triggers a
  major version upgrade — acknowledged, v3.0.0)
- Backend + both frontends bundle cleanly with esbuild (syntax + import check)
- Development v4.11.0 deployed; installed + upgraded on the demo site
  (one-atlas-hxwk.atlassian.net, Jira + Confluence) with the new graph scopes
  granted. Live UI verification of the Teamwork Graph section PASSED
  2026-11-29 17:06–17:07: a real team ("Mobile App Team") linked to the MOBL
  project renders on the page with the −5 pt documentation deduction (score
  27 → 22/100), and the Rovo agent's first readiness answer ends with the
  one-line graph summary.
- Production: **v3.0.0** live via the submitted install link (deployed
  2026-11-29, same code as development v4.11.0 minus the temporary probe and
  debug line).

## Status / known notes

- Devpost submission (record 1324941) is SUBMITTED and editable until
  2026-12-22 12:00 PT; the description is being updated to add the Teamwork
  Graph integration once the development verification passes.

## License

MIT — see `LICENSE` (to be added on publish).
