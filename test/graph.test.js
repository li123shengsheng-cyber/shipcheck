/**
 * Unit tests for src/lib/graph.js (Teamwork Graph) and the graph signal in
 * src/lib/analyze.js — run with: node --test test/
 * Uses only node:test / node:assert, no dependencies, no Forge runtime.
 * The fetchReleaseGraph test fakes the `asUser()` object (requestTeamworkGraph
 * returning canned GraphQL payloads), so no network or Forge runtime is needed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  projectSpaceAri, issueAri, parseTeams, parseSpaces, parseMembers,
  parseWorkItemCount, parseGoals, parseExternal, fetchReleaseGraph, hasLinkedDocs,
  resolveCloudId, buildGraphSummary, GRAPH_QUERIES,
} from '../src/lib/graph.js';
import { computeReadiness, applyGraphSignals, GRAPH_DOCS_DEDUCTION, normalizeIssue } from '../src/lib/analyze.js';

const CLOUD = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

test('projectSpaceAri / issueAri build standard ARIs (colon after site id), null when inputs missing', () => {
  assert.equal(projectSpaceAri(CLOUD, '10001'), `ari:cloud:jira:${CLOUD}:project/10001`);
  assert.equal(issueAri(CLOUD, '20002'), `ari:cloud:jira:${CLOUD}:issue/20002`);
  assert.equal(projectSpaceAri(null, '10001'), null);
  assert.equal(projectSpaceAri(CLOUD, null), null);
  assert.equal(issueAri(CLOUD, undefined), null);
});

test('graph queries: operation names are [company]_[operation] (the API rejects CamelCase)', () => {
  for (const [name, q] of Object.entries(GRAPH_QUERIES)) {
    const m = q.match(/query\s+([A-Za-z0-9_]+)\s*\(/);
    assert.ok(m, `${name} has a named operation`);
    assert.match(m[1], /^[a-z]{3,}(_[a-z]{4,})+$/, `${name} operation "${m[1]}" must be [company]_[operation]`);
  }
});

test('graph queries: JiraWorkItem selects id only (title/name do not exist on that type)', () => {
  const q = GRAPH_QUERIES.WORK_ITEMS_QUERY;
  const block = (q.match(/on JiraWorkItem\s*\{([^}]*)\}/) || [])[1] || '';
  assert.equal(block.trim(), 'id', 'work-items query selects id only on JiraWorkItem');
});

test('resolveCloudId: invocation context beats payload beats getAppContext, null when all empty', () => {
  const appCtx = { installation: { contexts: [{ cloudId: 'from-app-context' }] } };
  assert.equal(resolveCloudId({ cloudId: 'from-context' }, { cloudId: 'from-payload' }, appCtx), 'from-context');
  assert.equal(resolveCloudId({}, { cloudId: 'from-payload' }, appCtx), 'from-payload');
  assert.equal(resolveCloudId(null, null, appCtx), 'from-app-context');
  assert.equal(resolveCloudId(null, {}, null), null);
  assert.equal(resolveCloudId({}, { cloudId: '' }, { installation: { contexts: [] } }), null);
});

test('buildGraphSummary: one line for every graph state', () => {
  assert.match(buildGraphSummary(null, 0), /not available/);
  assert.match(buildGraphSummary({ available: false }, 0), /not available/);
  assert.match(buildGraphSummary({ available: true, teams: [], spaces: [] }, 0), /no owning team found/);
  assert.match(buildGraphSummary({ available: true, teams: [], spaces: [] }, 0), /no documentation deduction applied/);
  const teamNoDocs = buildGraphSummary({ available: true, teams: [{ displayName: 'Mobile App Team' }], spaces: [{ kind: 'jira' }] }, 5);
  assert.match(teamNoDocs, /Mobile App Team/);
  assert.match(teamNoDocs, /no linked Confluence space/);
  assert.match(teamNoDocs, /−5 pts applied/);
  const teamDocs = buildGraphSummary({ available: true, teams: [{ displayName: 'Mobile App Team' }], spaces: [{ kind: 'confluence', name: 'Release Docs' }] }, 0);
  assert.match(teamDocs, /Mobile App Team/);
  assert.match(teamDocs, /Release Docs/);
  assert.match(teamDocs, /no deduction/);
});

test('parseTeams skips null nodes (the known Teamwork Graph null-node quirk)', () => {
  const data = {
    atlassianTeamsBySpace: {
      edges: [
        { node: { __typename: 'AtlassianTeam', id: 'ari:cloud:identity::team/t1', displayName: 'Mobile' } },
        { node: null },
        { node: { __typename: 'AtlassianTeam', id: 'ari:cloud:identity::team/t2', displayName: 'Platform' } },
      ],
    },
  };
  assert.deepEqual(parseTeams(data), [
    { id: 'ari:cloud:identity::team/t1', displayName: 'Mobile' },
    { id: 'ari:cloud:identity::team/t2', displayName: 'Platform' },
  ]);
  assert.deepEqual(parseTeams({}), []);
  assert.deepEqual(parseTeams(null), []);
});

test('graph queries: ExternalDeployment / ExternalPullRequest select only live-verified fields', () => {
  const q = GRAPH_QUERIES.ISSUE_LINKS_QUERY;
  const depBlock = (q.match(/on ExternalDeployment\s*\{([^}]*)\}/) || [])[1] || '';
  const prBlock = (q.match(/on ExternalPullRequest\s*\{([^}]*)\}/) || [])[1] || '';
  // Verified live via trial queries: ExternalDeployment has id/url/state/
  // displayName/createdAt (NO name/title/updatedAt); ExternalPullRequest has
  // id/url/title/displayName/createdAt (NO name/state/updatedAt/branches).
  for (const bad of ['name', 'title', 'updatedAt']) assert.ok(!new RegExp(`\\b${bad}\\b`).test(depBlock), `deployments must not select ${bad}`);
  for (const good of ['id', 'displayName', 'url']) assert.ok(new RegExp(`\\b${good}\\b`).test(depBlock), `deployments must select ${good}`);
  for (const bad of ['name', 'state', 'updatedAt', 'sourceBranch', 'targetBranch']) assert.ok(!new RegExp(`\\b${bad}\\b`).test(prBlock), `pull requests must not select ${bad}`);
  for (const good of ['id', 'title', 'displayName', 'url']) assert.ok(new RegExp(`\\b${good}\\b`).test(prBlock), `pull requests must select ${good}`);
});

test('graph queries: spaces query aliases key/name per fragment (unaliased key/name conflict: FieldsConflict)', () => {
  const q = GRAPH_QUERIES.SPACES_QUERY;
  assert.ok(/jiraKey:\s*key/.test(q), 'JiraSpace key is aliased');
  assert.ok(/jiraName:\s*name/.test(q), 'JiraSpace name is aliased');
  assert.ok(/confKey:\s*key/.test(q), 'ConfluenceSpace key is aliased');
  assert.ok(/confName:\s*name/.test(q), 'ConfluenceSpace name is aliased');
  // No bare `key` / `name` selections left (only inside the aliases).
  const bare = q.replace(/jiraKey:\s*key|jiraName:\s*name|confKey:\s*key|confName:\s*name/g, '');
  assert.ok(!/\bkey\b/.test(bare), 'no bare key selection');
  assert.ok(!/\bname\b/.test(bare), 'no bare name selection');
});

test('parseSpaces reads the per-fragment aliases', () => {
  const data = {
    spacesByAtlassianTeam: {
      edges: [
        { node: { __typename: 'JiraSpace', id: 'ari:cloud:jira:x/project/1', jiraKey: 'MOBL', jiraName: 'Mobile Dev' } },
        { node: { __typename: 'ConfluenceSpace', id: 'ari:cloud:confluence:x/space/9', confKey: 'DOCS', confName: 'Release Docs' } },
        { node: null },
      ],
    },
  };
  assert.deepEqual(parseSpaces(data), [
    { id: 'ari:cloud:jira:x/project/1', key: 'MOBL', name: 'Mobile Dev', kind: 'jira' },
    { id: 'ari:cloud:confluence:x/space/9', key: 'DOCS', name: 'Release Docs', kind: 'confluence' },
  ]);
});

test('parseExternal prefers displayName/title over name, falls back to url', () => {
  assert.deepEqual(
    parseExternal({ jiraWorkItemLinkedExternalDeployments: { edges: [{ node: { id: 'd1', displayName: 'prod', url: 'https://x' } }] } }, 'jiraWorkItemLinkedExternalDeployments'),
    [{ id: 'd1', name: 'prod' }],
  );
  assert.deepEqual(
    parseExternal({ jiraWorkItemLinkedExternalPullRequests: { edges: [{ node: { id: 'p1', title: 'Fix login', url: 'https://y' } }] } }, 'jiraWorkItemLinkedExternalPullRequests'),
    [{ id: 'p1', name: 'Fix login' }],
  );
  assert.deepEqual(
    parseExternal({ jiraWorkItemLinkedExternalDeployments: { edges: [{ node: { id: 'd2', url: 'https://z' } }] } }, 'jiraWorkItemLinkedExternalDeployments'),
    [{ id: 'd2', name: 'https://z' }],
  );
});

test('parseMembers / parseWorkItemCount / parseGoals / parseExternal', () => {
  assert.deepEqual(parseMembers({ atlassianTeamMembers: { edges: [{ node: { id: 'u1', name: 'Alice' } }, { node: null }] } }), [{ id: 'u1', name: 'Alice' }]);
  assert.equal(parseWorkItemCount({ jiraSpaceWorkItems: { edges: [{ node: { id: 'i1' } }, { node: { id: 'i2' } }] } }), 2);
  assert.equal(parseWorkItemCount({}), 0);
  assert.deepEqual(parseGoals({ jiraWorkItemGoals: { edges: [{ node: { id: 'g1', name: 'Ship 2.0' } }] } }), [{ id: 'g1', name: 'Ship 2.0' }]);
  assert.deepEqual(
    parseExternal({ jiraWorkItemLinkedExternalDeployments: { edges: [{ node: { id: 'd1', name: 'prod deploy' } }] } }, 'jiraWorkItemLinkedExternalDeployments'),
    [{ id: 'd1', name: 'prod deploy' }],
  );
});

test('hasLinkedDocs: true / false / null (unknown)', () => {
  assert.equal(hasLinkedDocs({ available: true, spaces: [{ kind: 'confluence' }] }), true);
  assert.equal(hasLinkedDocs({ available: true, spaces: [{ kind: 'jira' }] }), false);
  assert.equal(hasLinkedDocs({ available: false, spaces: [] }), null);
  assert.equal(hasLinkedDocs(null), null);
});

const NOW = new Date('2026-11-28T10:00:00Z');
function readinessFixture() {
  const raw = (key, done) => ({
    key,
    fields: {
      summary: key,
      status: { name: done ? 'Done' : 'To Do', statusCategory: { key: done ? 'done' : 'new' } },
      assignee: { displayName: 'Alice', accountId: 'a1' },
      customfield_10016: 3,
      updated: NOW.toISOString(), created: NOW.toISOString(), duedate: null,
      fixVersions: [], issuelinks: [], labels: [],
    },
  });
  const issues = [raw('A-1', true), raw('A-2', false)].map(normalizeIssue);
  return computeReadiness(issues, NOW); // 1 of 2 done → 30 + 15 + 10 + 15 = 70
}

test('applyGraphSignals: deducts 5 only when a team exists but has no Confluence space', () => {
  const r = readinessFixture();
  assert.equal(r.score, 70);

  const withTeamNoDocs = { available: true, teams: [{ id: 't1', displayName: 'Mobile' }], spaces: [{ id: 'p1', kind: 'jira' }] };
  const d = applyGraphSignals(r, withTeamNoDocs);
  assert.equal(d.score, 65);
  assert.equal(d.graphDeduction, GRAPH_DOCS_DEDUCTION);
  assert.equal(d.band, 'At risk');
  assert.ok(d.reasons.some((x) => x.includes('no linked Confluence space')), d.reasons.join(' | '));
  assert.equal(r.score, 70, 'input is not mutated');

  // Docs linked → no deduction.
  const withDocs = { available: true, teams: [{ id: 't1', displayName: 'Mobile' }], spaces: [{ id: 's1', kind: 'confluence' }] };
  assert.equal(applyGraphSignals(r, withDocs).score, 70);

  // No team at all → no deduction (empty graph results are ambiguous).
  assert.equal(applyGraphSignals(r, { available: true, teams: [], spaces: [] }).score, 70);

  // Graph unavailable → unchanged.
  assert.equal(applyGraphSignals(r, { available: false, teams: [], spaces: [] }).score, 70);
  assert.equal(applyGraphSignals(r, null).score, 70);
});

test('applyGraphSignals: score floors at 0 and band recomputes', () => {
  const r = { total: 1, done: 0, open: 1, blocked: 1, unestimated: 0, unassigned: 0, overdue: 0, score: 3, band: 'Off track', reasons: [] };
  const d = applyGraphSignals(r, { available: true, teams: [{ id: 't1', displayName: 'T' }], spaces: [] });
  assert.equal(d.score, 0);
  assert.equal(d.band, 'Off track');
});

// Fake asUser() object: requestTeamworkGraph answers canned payloads by query text.
function fakeApi(routes) {
  return {
    async requestTeamworkGraph(query) {
      for (const [needle, body] of routes) {
        if (query.includes(needle)) return { ok: true, json: async () => body };
      }
      return { ok: true, json: async () => ({ data: {} }) };
    },
  };
}

test('fetchReleaseGraph: aggregates teams, spaces, members, work items, issue links', async () => {
  const api = fakeApi([
    ['atlassianTeamsBySpace', { data: { atlassianTeamsBySpace: { edges: [{ node: { __typename: 'AtlassianTeam', id: 'team-1', displayName: 'Mobile' } }] } } }],
    ['jiraSpaceWorkItems', { data: { jiraSpaceWorkItems: { edges: [{ node: { id: 'i1' } }, { node: { id: 'i2' } }, { node: { id: 'i3' } }] } } }],
    ['spacesByAtlassianTeam', { data: { spacesByAtlassianTeam: { edges: [{ node: { __typename: 'ConfluenceSpace', id: 'sp-1', confKey: 'DOCS', confName: 'Release Docs' } }] } } }],
    ['atlassianTeamMembers', { data: { atlassianTeamMembers: { edges: [{ node: { id: 'u1', name: 'Alice' } }, { node: { id: 'u2', name: 'Bob' } }] } } }],
    ['shipcheck_issuelinks', {
      data: {
        jiraWorkItemGoals: { edges: [{ node: { id: 'g1', name: 'Ship 2.0' } }] },
        jiraWorkItemLinkedExternalDeployments: { edges: [{ node: { id: 'd1', name: 'prod' } }] },
        jiraWorkItemLinkedExternalPullRequests: { edges: [] },
      },
    }],
  ]);
  const g = await fetchReleaseGraph(api, { cloudId: CLOUD, projectId: '10001', blockedIssues: [{ key: 'MOBL-2', id: '20002' }] });
  assert.equal(g.available, true);
  assert.deepEqual(g.teams, [{ id: 'team-1', displayName: 'Mobile' }]);
  assert.deepEqual(g.spaces, [{ id: 'sp-1', key: 'DOCS', name: 'Release Docs', kind: 'confluence' }]);
  assert.equal(g.members.length, 2);
  assert.equal(g.workItemCount, 3);
  assert.deepEqual(g.goalsByIssue['MOBL-2'], [{ id: 'g1', name: 'Ship 2.0' }]);
  assert.deepEqual(g.deploymentsByIssue['MOBL-2'], [{ id: 'd1', name: 'prod' }]);
  assert.deepEqual(g.pullRequestsByIssue['MOBL-2'], []);
  assert.deepEqual(g.errors, []);
});

test('fetchReleaseGraph: a failing issue-links query cannot blank teams / work items (queries are independent)', async () => {
  const api = fakeApi([
    ['atlassianTeamsBySpace', { data: { atlassianTeamsBySpace: { edges: [{ node: { __typename: 'AtlassianTeam', id: 'team-1', displayName: 'Mobile' } }] } } }],
    ['jiraSpaceWorkItems', { data: { jiraSpaceWorkItems: { edges: [{ node: { id: 'i1' } }, { node: { id: 'i2' } }] } } }],
    ['spacesByAtlassianTeam', { data: { spacesByAtlassianTeam: { edges: [{ node: { __typename: 'ConfluenceSpace', id: 'sp-1', confKey: 'DOCS', confName: 'Release Docs' } }] } } }],
    ['atlassianTeamMembers', { data: { atlassianTeamMembers: { edges: [{ node: { id: 'u1', name: 'Alice' } }] } } }],
    ['shipcheck_issuelinks', { errors: [{ message: "Validation error (FieldUndefined) : Field 'name' in type 'ExternalDeployment' is undefined" }] }],
  ]);
  const g = await fetchReleaseGraph(api, { cloudId: CLOUD, projectId: '10001', blockedIssues: [{ key: 'MOBL-47', id: '20002' }] });
  assert.equal(g.available, true);
  assert.deepEqual(g.teams, [{ id: 'team-1', displayName: 'Mobile' }]);
  assert.equal(g.workItemCount, 2);
  assert.deepEqual(g.spaces, [{ id: 'sp-1', key: 'DOCS', name: 'Release Docs', kind: 'confluence' }]);
  assert.equal(g.members.length, 1);
  assert.deepEqual(g.goalsByIssue, {});
  assert.ok(g.errors.some((e) => e.startsWith('MOBL-47:')), g.errors.join(' | '));
  // Debug record: resolved site + ARI and per-query outcome.
  assert.equal(g.debug.cloudId, CLOUD);
  assert.equal(g.debug.spaceAri, `ari:cloud:jira:${CLOUD}:project/10001`);
  assert.equal(g.debug.perQuery.teams.ok, true);
  assert.equal(g.debug.perQuery.teams.count, 1);
  assert.equal(g.debug.perQuery.workItems.count, 2);
  assert.equal(g.debug.perQuery['links:MOBL-47'].ok, false);
});

test('fetchReleaseGraph: never throws — missing cloudId / failing queries degrade gracefully', async () => {
  const g1 = await fetchReleaseGraph(fakeApi([]), { cloudId: null, projectId: '10001' });
  assert.equal(g1.available, false);

  const failingApi = { async requestTeamworkGraph() { throw new Error('network down'); } };
  const g2 = await fetchReleaseGraph(failingApi, { cloudId: CLOUD, projectId: '10001', blockedIssues: [{ key: 'MOBL-2', id: '20002' }] });
  assert.equal(g2.available, true); // the call was attempted
  assert.deepEqual(g2.teams, []);
  assert.equal(g2.workItemCount, null);
  assert.ok(g2.errors.length > 0);

  const errorBodyApi = { async requestTeamworkGraph() { return { ok: true, json: async () => ({ errors: [{ message: 'field X is unknown' }] }) }; } };
  const g3 = await fetchReleaseGraph(errorBodyApi, { cloudId: CLOUD, projectId: '10001' });
  assert.equal(g3.available, true);
  assert.ok(g3.errors.some((e) => e.includes('field X is unknown')));
});
