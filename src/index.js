/**
 * ShipCheck — Forge function entry points.
 * - `handler`: UI Kit resolver for the project page and issue panel.
 * - `getReadinessAction` / `listBlockersAction` / `listOverloadedAction`:
 *   Rovo agent actions (GET only, read live Jira data, no writes, no LLM calls).
 */
import { makeResolver } from '@forge/resolver';
import {
  computeReadiness, findBlockerChains, findStale,
  workloadByAssignee, standupDigest, issueRisk,
} from './lib/analyze.js';
import {
  fetchProjects, fetchProjectVersions, fetchProjectIssues, fetchProjectIssueContext,
} from './lib/jira.js';

// NOTE: use makeResolver (named export), NOT `new Resolver()` (default export).
// The Forge function bundler resolves the default export of @forge/resolver to
// a namespace object, so `new Resolver()` throws
// "out_namespaceObject is not a constructor" at module load and every
// invocation fails. Named imports resolve by property access and work.
export const handler = makeResolver({
  getProjects: async () => fetchProjects(),

  getVersions: async ({ payload }) => fetchProjectVersions(payload.projectKey),

  getReadiness: async ({ payload }) => {
    const { projectKey, version } = payload;
    const issues = await fetchProjectIssues(projectKey, version || '');
    const now = new Date();
    return {
      projectKey,
      version: version || null,
      readiness: computeReadiness(issues, now),
      blockers: findBlockerChains(issues),
      stale: findStale(issues, now),
      workload: workloadByAssignee(issues),
      digest: standupDigest(issues, now),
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

export async function getReadinessAction(payload) {
  const { projectKey, version, issues } = await loadScope(payload);
  const r = computeReadiness(issues, new Date());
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
