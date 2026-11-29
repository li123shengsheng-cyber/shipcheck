# Privacy Policy — ShipCheck

Last updated: 2026-11-29

ShipCheck is a Forge app for Jira that computes release-readiness signals from
live Jira data. This policy explains what data the app touches.

## What the app does with your data

ShipCheck reads Jira issues, projects, versions, and user display names through
Atlassian's Forge runtime, using only the `read:jira-work` and `read:jira-user`
scopes. It computes a readiness score, blocker chains, workload signals, and
stale-work lists in memory and shows them in the Jira UI and in Rovo answers.

ShipCheck also reads release context from Atlassian's Teamwork Graph (Preview)
through the Forge runtime, using only read-only graph scopes
(`read:graph:project:jira`, `read:graph:issue:jira`,
`read:graph:team:atlassian`, `read:graph:space:confluence`,
`read:graph:user:atlassian`, `read:graph:goal:atlassian`,
`read:graph:deployment:external`, `read:graph:pull-request:external`): the
owning team and its members, spaces linked to that team, goals, deployments
and pull requests linked to blocked issues. These reads are used only to show
release context and to adjust the readiness score when an owning team has no
linked Confluence space. Like all other reads, they happen in memory and are
never stored.

## What the app stores

**Nothing.** ShipCheck has no database, no external service, and no storage of
its own. It does not store, copy, or retain any personal data, Jira content, or
user information. All computation happens inside Atlassian's Forge runtime, and
results exist only while the page or conversation is open.

## What the app sends anywhere

**Nothing.** ShipCheck makes no network calls to any third party. It does not
use analytics, tracking, cookies, or advertising. It does not call any large
language model or external API.

## Contact

Questions about this policy: shengsheng Lee — li123shengsheng@gmail.com
