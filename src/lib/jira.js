/**
 * ShipCheck — Jira REST access via Forge's product API (asUser).
 * All functions return normalized issues (see src/lib/analyze.js).
 */
// NOTE: use named imports only. The Forge function bundler resolves the
// default export of CJS packages to a namespace object, which broke
// `new Resolver()` in src/index.js ("out_namespaceObject is not a
// constructor"). `asUser` (named) is identical to `api.asUser` (default).
import { asUser, route } from '@forge/api';
import { normalizeIssue } from './analyze.js';

const FIELDS = [
  'summary', 'status', 'assignee', 'priority', 'issuelinks',
  'fixVersions', 'duedate', 'updated', 'created', 'labels',
  'customfield_10016', // story points on most Jira Software sites; null elsewhere
].join(',');

/** POST /rest/api/3/search/jql — the current Jira search endpoint. */
async function searchJql(jql, maxResults = 100) {
  const res = await asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields: FIELDS.split(','), maxResults }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Jira search failed (${res.status}): ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  return (data.issues || []).map(normalizeIssue);
}

export async function fetchProjects() {
  const res = await asUser().requestJira(route`/rest/api/3/project/search?maxResults=100`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Failed to list projects (${res.status})`);
  const data = await res.json();
  return (data.values || []).map((p) => ({ key: p.key, id: p.id || null, name: p.name, projectTypeKey: p.projectTypeKey }));
}

export async function fetchProjectVersions(projectKey) {
  const res = await asUser().requestJira(route`/rest/api/3/project/${projectKey}/versions`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (Array.isArray(data) ? data : []).map((v) => ({ id: v.id, name: v.name, released: !!v.released }));
}

export async function fetchProjectIssues(projectKey, version = '') {
  let jql = `project = ${projectKey} ORDER BY updated DESC`;
  if (version) {
    const safe = version.replace(/"/g, '\\"');
    jql = `project = ${projectKey} AND fixVersion = "${safe}" ORDER BY updated DESC`;
  }
  return searchJql(jql);
}

export async function fetchIssue(key) {
  const res = await asUser().requestJira(route`/rest/api/3/issue/${key}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`Failed to load issue ${key} (${res.status})`);
  return normalizeIssue(await res.json());
}

export async function fetchProjectIssueContext(key) {
  const issue = await fetchIssue(key);
  // Siblings in the same project give the panel its dependency context.
  const projectKey = key.split('-')[0];
  const siblings = await fetchProjectIssues(projectKey);
  return { issue, siblings };
}
