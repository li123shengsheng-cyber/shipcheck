/**
 * ShipCheck — Teamwork Graph access (Atlassian Teamwork Graph, Preview).
 *
 * Reads cross-product release context through the Teamwork Graph GraphQL API
 * via `api.asUser().requestTeamworkGraph()` — curated queries only, no
 * registration step, no raw Cypher. Every call is wrapped so a graph failure
 * (or a site with no graph data) can never break the readiness page: the
 * feature degrades to honest "not found" states instead of errors.
 *
 * Scopes required (manifest.yml): read:graph:project:jira,
 * read:graph:issue:jira, read:graph:team:atlassian,
 * read:graph:space:confluence, read:graph:user:atlassian,
 * read:graph:goal:atlassian, read:graph:deployment:external,
 * read:graph:pull-request:external.
 *
 * NOTE on empty results: a missing scope returns an empty result, not an
 * error (the API fails closed). So "no team found" is ambiguous — it can mean
 * genuinely no team, or a scope the admin didn't grant. The UI says "not
 * found in Teamwork Graph" rather than claiming the team doesn't exist, and
 * the readiness deduction only fires when a team IS found but has no linked
 * Confluence space (see applyGraphSignals in analyze.js).
 */

const FIRST = 25; // curated queries cap `first` at 25

/** ARI of a Jira project (a JiraSpace in the graph). */
export function projectSpaceAri(cloudId, projectId) {
  if (!cloudId || !projectId) return null;
  return `ari:cloud:jira:${cloudId}/project/${projectId}`;
}

/** ARI of a Jira issue (a JiraWorkItem in the graph). */
export function issueAri(cloudId, issueId) {
  if (!cloudId || !issueId) return null;
  return `ari:cloud:jira:${cloudId}/issue/${issueId}`;
}

/** Pull the `node` objects out of a Relay connection, skipping null nodes. */
function edgesToNodes(connection) {
  if (!connection || !Array.isArray(connection.edges)) return [];
  return connection.edges.map((e) => e && e.node).filter(Boolean);
}

/** Parse atlassianTeamsBySpace → [{ id, displayName }]. */
export function parseTeams(data) {
  return edgesToNodes(data && data.atlassianTeamsBySpace).map((t) => ({
    id: t.id || null,
    displayName: t.displayName || t.name || null,
  })).filter((t) => t.id);
}

/** Parse spacesByAtlassianTeam → [{ id, key, name, kind }]. kind is 'jira' | 'confluence' | 'other'. */
export function parseSpaces(data) {
  return edgesToNodes(data && data.spacesByAtlassianTeam).map((s) => {
    const kind = s.__typename === 'JiraSpace' ? 'jira'
      : s.__typename === 'ConfluenceSpace' ? 'confluence' : 'other';
    return { id: s.id || null, key: s.key || null, name: s.name || null, kind };
  }).filter((s) => s.id);
}

/** Parse atlassianTeamMembers → [{ id, name }]. */
export function parseMembers(data) {
  return edgesToNodes(data && data.atlassianTeamMembers).map((u) => ({
    id: u.id || null,
    name: u.name || u.displayName || null,
  })).filter((u) => u.id);
}

/** Parse jiraSpaceWorkItems → count of work items the graph sees in the project. */
export function parseWorkItemCount(data) {
  const nodes = edgesToNodes(data && data.jiraSpaceWorkItems);
  return nodes.length;
}

/** Parse jiraWorkItemGoals → [{ id, name }]. */
export function parseGoals(data) {
  return edgesToNodes(data && data.jiraWorkItemGoals).map((g) => ({
    id: g.id || null,
    name: g.name || g.title || null,
  })).filter((g) => g.id);
}

/** Parse jiraWorkItemLinkedExternalDeployments / PullRequests → [{ id, name }]. */
export function parseExternal(data, field) {
  return edgesToNodes(data && data[field]).map((n) => ({
    id: n.id || null,
    name: n.name || n.title || null,
  })).filter((n) => n.id);
}

const TEAMS_QUERY = `
  query ShipCheckTeams($spaceAri: ID!) {
    atlassianTeamsBySpace(spaceAri: $spaceAri, first: 5) {
      edges { node { __typename ... on AtlassianTeam { id displayName } } }
    }
  }
`;

const SPACES_QUERY = `
  query ShipCheckSpaces($teamAri: ID!) {
    spacesByAtlassianTeam(teamAri: $teamAri, first: 10) {
      edges { node {
        __typename
        ... on JiraSpace { id key name }
        ... on ConfluenceSpace { id key name }
      } }
    }
  }
`;

const MEMBERS_QUERY = `
  query ShipCheckMembers($teamAri: ID!) {
    atlassianTeamMembers(teamAri: $teamAri, first: 25) {
      edges { node { __typename ... on AtlassianUser { id name } } }
    }
  }
`;

const WORK_ITEMS_QUERY = `
  query ShipCheckWorkItems($spaceAri: ID!) {
    jiraSpaceWorkItems(spaceAri: $spaceAri, first: 25) {
      edges { node { __typename ... on JiraWorkItem { id title } } }
    }
  }
`;

const ISSUE_LINKS_QUERY = `
  query ShipCheckIssueLinks($issueAri: ID!) {
    jiraWorkItemGoals(id: $issueAri, first: 5) {
      edges { node { __typename ... on AtlassianGoal { id name } } }
    }
    jiraWorkItemLinkedExternalDeployments(id: $issueAri, first: 5) {
      edges { node { __typename ... on ExternalDeployment { id name } } }
    }
    jiraWorkItemLinkedExternalPullRequests(id: $issueAri, first: 5) {
      edges { node { __typename ... on ExternalPullRequest { id name } } }
    }
  }
`;

/** Run one graph query; returns { data } or { error } — never throws. */
async function runQuery(api, query, variables) {
  try {
    const res = await api.requestTeamworkGraph(query, variables);
    const body = await res.json();
    if (body && Array.isArray(body.errors) && body.errors.length > 0) {
      return { error: body.errors.map((e) => e.message || 'GraphQL error').join('; ') };
    }
    return { data: (body && body.data) || {} };
  } catch (e) {
    return { error: e && e.message ? e.message : String(e) };
  }
}

/**
 * Fetch release context for a project from Teamwork Graph.
 * `api` is the `asUser()` object from @forge/api (injected so tests can fake it).
 * `blockedIssues` is [{ key, id }] (numeric Jira ids) — at most the first 3 are queried.
 * Never throws: on any failure it returns { available: false, ...empty }.
 */
export async function fetchReleaseGraph(api, { cloudId, projectId, blockedIssues = [] }) {
  const empty = {
    available: false,
    teams: [], spaces: [], members: [],
    workItemCount: null,
    goalsByIssue: {}, deploymentsByIssue: {}, pullRequestsByIssue: {},
    errors: [],
  };
  const spaceAri = projectSpaceAri(cloudId, projectId);
  if (!spaceAri || !api || typeof api.requestTeamworkGraph !== 'function') return empty;

  const result = { ...empty, available: true };

  // Owning team(s) for the project.
  const teamsRes = await runQuery(api, TEAMS_QUERY, { spaceAri });
  if (teamsRes.error) { result.errors.push(`teams: ${teamsRes.error}`); }
  else result.teams = parseTeams(teamsRes.data);

  // Graph health check: work items the graph sees in this project.
  const wiRes = await runQuery(api, WORK_ITEMS_QUERY, { spaceAri });
  if (wiRes.error) { result.errors.push(`work-items: ${wiRes.error}`); }
  else result.workItemCount = parseWorkItemCount(wiRes.data);

  // Team details: linked spaces (the release's documentation home + other
  // projects the team owns) and members — only for the first team.
  const team = result.teams[0];
  if (team) {
    const [spacesRes, membersRes] = await Promise.all([
      runQuery(api, SPACES_QUERY, { teamAri: team.id }),
      runQuery(api, MEMBERS_QUERY, { teamAri: team.id }),
    ]);
    if (spacesRes.error) result.errors.push(`spaces: ${spacesRes.error}`);
    else result.spaces = parseSpaces(spacesRes.data);
    if (membersRes.error) result.errors.push(`members: ${membersRes.error}`);
    else result.members = parseMembers(membersRes.data);
  }

  // Per blocked issue: linked goals, deployments, pull requests.
  for (const issue of blockedIssues.slice(0, 3)) {
    const ari = issueAri(cloudId, issue.id);
    if (!ari) continue;
    const linksRes = await runQuery(api, ISSUE_LINKS_QUERY, { issueAri: ari });
    if (linksRes.error) {
      result.errors.push(`${issue.key}: ${linksRes.error}`);
      continue;
    }
    result.goalsByIssue[issue.key] = parseGoals(linksRes.data);
    result.deploymentsByIssue[issue.key] = parseExternal(linksRes.data, 'jiraWorkItemLinkedExternalDeployments');
    result.pullRequestsByIssue[issue.key] = parseExternal(linksRes.data, 'jiraWorkItemLinkedExternalPullRequests');
  }

  return result;
}

/** Convenience: does the graph show linked Confluence documentation? */
export function hasLinkedDocs(graph) {
  if (!graph || !graph.available) return null; // unknown
  return (graph.spaces || []).some((s) => s.kind === 'confluence');
}
