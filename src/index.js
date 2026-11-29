/**
 * ShipCheck — Forge function entry points.
 * - `handler`: UI Kit resolver for the project page and issue panel.
 * - `getReadinessAction` / `listBlockersAction` / `listOverloadedAction`:
 *   Rovo agent actions (GET only, read live Jira data, no writes, no LLM calls).
 */
import { makeResolver } from '@forge/resolver';
import { asUser, getAppContext } from '@forge/api';
import {
  computeReadiness, findBlockerChains, findStale,
  workloadByAssignee, standupDigest, issueRisk, applyGraphSignals,
} from './lib/analyze.js';
import { fetchReleaseGraph, resolveCloudId, buildGraphSummary } from './lib/graph.js';
import {
  fetchProjects, fetchProjectVersions, fetchProjectIssues, fetchProjectIssueContext,
} from './lib/jira.js';

/** getAppContext() throws outside a Forge runtime; callers want null then. */
function appContextSafe() {
  try { return getAppContext(); } catch (e) { return null; }
}

// NOTE: use makeResolver (named export), NOT `new Resolver()` (default export).
// The Forge function bundler resolves the default export of @forge/resolver to
// a namespace object, so `new Resolver()` throws
// "out_namespaceObject is not a constructor" at module load and every
// invocation fails. Named imports resolve by property access and work.
export const handler = makeResolver({
  getProjects: async () => fetchProjects(),

  getVersions: async ({ payload }) => fetchProjectVersions(payload.projectKey),

  getReadiness: async ({ payload, context }) => {
    const { projectKey, version } = payload;
    const issues = await fetchProjectIssues(projectKey, version || '');
    const now = new Date();
    const blockers = findBlockerChains(issues);
    const readiness = computeReadiness(issues, now);
    // Teamwork Graph release context (best-effort: a graph failure or a site
    // without graph data never breaks the page). cloudId is resolved by the
    // single canonical helper (invocation context → frontend payload →
    // getAppContext installation contexts) so the page and the Rovo action
    // query the same site; projectId is resolved from the project key.
    let graph = null;
    try {
      const cloudId = resolveCloudId(context, payload, appContextSafe());
      let projectId = payload.projectId || null;
      if (!projectId) {
        const projects = await fetchProjects();
        projectId = (projects.find((p) => p.key === projectKey) || {}).id || null;
      }
      if (cloudId && projectId) {
        const byKey = new Map(issues.map((i) => [i.key, i]));
        const blockedIssues = blockers.chains.slice(0, 3)
          .map((c) => byKey.get(c.key))
          .filter((i) => i && i.id)
          .map((i) => ({ key: i.key, id: i.id }));
        graph = await fetchReleaseGraph(asUser(), { cloudId, projectId, blockedIssues });
      }
    } catch (e) {
      graph = { available: false, teams: [], spaces: [], members: [], workItemCount: null, goalsByIssue: {}, deploymentsByIssue: {}, pullRequestsByIssue: {}, errors: [e && e.message ? e.message : String(e)] };
    }
    const adjustedReadiness = applyGraphSignals(readiness, graph);
    return {
      projectKey,
      version: version || null,
      readiness: adjustedReadiness,
      blockers,
      stale: findStale(issues, now),
      workload: workloadByAssignee(issues),
      digest: standupDigest(issues, now),
      graph,
      graphSummary: buildGraphSummary(graph, adjustedReadiness.graphDeduction || 0),
    };
  },

  getIssueRisk: async ({ payload }) => {
    const { issue, siblings } = await fetchProjectIssueContext(payload.issueKey);
    return issueRisk(issue, siblings);
  },
});

/** Shared by the Rovo actions: load + normalize a project's issues. */
async function loadScope(payload) {
  const projectKey = (payload.projectKey || '').trim();
  if (!projectKey) throw new Error('projectKey is required.');
  const version = (payload.version || '').trim();
  const issues = await fetchProjectIssues(projectKey, version);
  return { projectKey, version: version || null, issues };
}

export async function getReadinessAction(payload, context) {
  const { projectKey, version, issues } = await loadScope(payload);
  const r = computeReadiness(issues, new Date());
  // Teamwork Graph summary (best-effort — the action works without it when
  // no cloudId resolves). The result ALWAYS carries a one-line graphSummary
  // so the agent states the graph finding in every readiness answer without
  // being asked. cloudId uses the same canonical helper as the project page.
  let graph = null;
  let adjusted = r;
  try {
    const cloudId = resolveCloudId(context, payload, appContextSafe());
    let projectId = null;
    if (cloudId) {
      const projects = await fetchProjects();
      projectId = (projects.find((p) => p.key === projectKey) || {}).id || null;
    }
    if (cloudId && projectId) {
      const { chains } = findBlockerChains(issues);
      const byKey = new Map(issues.map((i) => [i.key, i]));
      const blockedIssues = chains.slice(0, 3)
        .map((c) => byKey.get(c.key))
        .filter((i) => i && i.id)
        .map((i) => ({ key: i.key, id: i.id }));
      const full = await fetchReleaseGraph(asUser(), { cloudId, projectId, blockedIssues });
      adjusted = applyGraphSignals(r, full);
      graph = {
        teams: (full.teams || []).map((t) => t.displayName).filter(Boolean),
        confluenceSpaces: (full.spaces || []).filter((s) => s.kind === 'confluence').map((s) => s.name).filter(Boolean),
        otherProjects: (full.spaces || []).filter((s) => s.kind === 'jira').map((s) => s.name).filter(Boolean),
        docsLinked: (full.spaces || []).some((s) => s.kind === 'confluence'),
        docsDeduction: adjusted.graphDeduction || 0,
      };
      return {
        project: projectKey,
        version,
        score: adjusted.score,
        band: adjusted.band,
        total: adjusted.total,
        done: adjusted.done,
        open: adjusted.open,
        blocked: adjusted.blocked,
        overdue: adjusted.overdue,
        unestimated: adjusted.unestimated,
        unassigned: adjusted.unassigned,
        reasons: adjusted.reasons,
        graph,
        graphSummary: buildGraphSummary(full, adjusted.graphDeduction || 0),
      };
    }
  } catch (e) {
    graph = null; // graph is advisory only — never fail the action over it
  }
  return {
    project: projectKey,
    version,
    score: r.score,
    band: r.band,
    total: r.total,
    done: r.done,
    open: r.open,
    blocked: r.blocked,
    overdue: r.overdue,
    unestimated: r.unestimated,
    unassigned: r.unassigned,
    reasons: r.reasons,
    graph,
    graphSummary: buildGraphSummary(null, 0),
  };
}

export async function listBlockersAction(payload) {
  const { projectKey, version, issues } = await loadScope(payload);
  const { chains, cycles } = findBlockerChains(issues);
  return {
    project: projectKey,
    version,
    blockedCount: chains.length,
    cycles,
    blockers: chains.slice(0, 20).map((c) => ({
      issue: c.key,
      summary: c.summary,
      chainDepth: c.depth,
      rootBlocker: c.rootBlocker,
      rootSummary: c.rootSummary,
      rootAssignee: c.rootAssignee,
      blockedBy: c.blockedBy,
    })),
  };
}

export async function listOverloadedAction(payload) {
  const { projectKey, version, issues } = await loadScope(payload);
  const workload = workloadByAssignee(issues);
  return {
    project: projectKey,
    version,
    overloaded: workload.filter((w) => w.overloaded),
    workload: workload.slice(0, 20),
  };
}
