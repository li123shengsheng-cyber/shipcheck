/**
 * ShipCheck — pure analysis logic.
 *
 * Everything in this file is a pure function over plain Jira issue JSON, so it
 * can be unit-tested in plain Node with no Forge runtime. No imports here.
 */

export const STALE_DAYS = 7;
export const OVERLOADED_OPEN_ISSUES = 5;
export const OVERLOADED_POINTS = 20;

/** Minimal normalized view of a Jira issue used by every analysis. */
export function normalizeIssue(raw) {
  const f = raw.fields || {};
  const links = (f.issuelinks || []).map((l) => {
    if (l.outwardIssue) {
      return { type: l.type?.outward || l.type?.name || 'relates to', key: l.outwardIssue.key, status: l.outwardIssue.fields?.status?.name || '', done: isDoneStatus(l.outwardIssue.fields?.status) };
    }
    if (l.inwardIssue) {
      return { type: l.type?.inward || l.type?.name || 'relates to', key: l.inwardIssue.key, status: l.inwardIssue.fields?.status?.name || '', done: isDoneStatus(l.inwardIssue.fields?.status) };
    }
    return null;
  }).filter(Boolean);

  return {
    key: raw.key,
    id: raw.id || null, // numeric Jira id — needed for Teamwork Graph ARIs
    summary: f.summary || '',
    status: f.status?.name || 'Unknown',
    statusCategory: f.status?.statusCategory?.key || '',
    assignee: f.assignee?.displayName || null,
    assigneeId: f.assignee?.accountId || null,
    priority: f.priority?.name || null,
    points: typeof f.customfield_10016 === 'number' ? f.customfield_10016 : null,
    updated: f.updated || null,
    created: f.created || null,
    duedate: f.duedate || null,
    fixVersions: (f.fixVersions || []).map((v) => v.name),
    links,
    labels: f.labels || [],
  };
}

export function isDoneStatus(status) {
  if (!status) return false;
  const key = status.statusCategory?.key || '';
  if (key) return key === 'done';
  return /^(done|closed|resolved)$/i.test(status.name || '');
}

export function isDone(issue) {
  return issue.statusCategory === 'done';
}

/**
 * Teamwork Graph signal: fold release-context findings into a readiness
 * verdict. Only fires when the graph positively found an owning team that has
 * NO linked Confluence space — the release is not documented where the team
 * works. No deduction when no team was found (empty graph results are
 * ambiguous: they can also mean a scope the admin didn't grant), and no
 * deduction when documentation IS linked. Deducts a flat 5 points, floor 0,
 * and recomputes the band. Returns a new object; never mutates its input.
 */
export const GRAPH_DOCS_DEDUCTION = 5;

export function applyGraphSignals(readiness, graph) {
  if (!graph || !graph.available) return readiness;
  const teams = graph.teams || [];
  const spaces = graph.spaces || [];
  if (teams.length === 0) return readiness;
  if (spaces.some((s) => s.kind === 'confluence')) return readiness;
  const score = Math.max(0, readiness.score - GRAPH_DOCS_DEDUCTION);
  const band = score >= 80 ? 'On track' : score >= 55 ? 'At risk' : 'Off track';
  const teamName = teams[0].displayName || 'the owning team';
  return {
    ...readiness,
    score,
    band,
    graphDeduction: GRAPH_DOCS_DEDUCTION,
    reasons: [
      ...readiness.reasons,
      `Owning team ${teamName} has no linked Confluence space — release documentation not found in Teamwork Graph (−${GRAPH_DOCS_DEDUCTION} pts).`,
    ],
  };
}
export function blockersOf(issue) {
  return issue.links.filter((l) => /blocked by/i.test(l.type));
}

/** Issues this issue blocks. */
export function blockedByThis(issue) {
  return issue.links.filter((l) => /^blocks$/i.test(l.type));
}

export function isBlocked(issue) {
  return blockersOf(issue).some((b) => !b.done);
}

/**
 * Release-readiness score (0-100) for a set of issues.
 * 60 pts completion ratio + 15 pts not-blocked + 10 pts estimated + 15 pts on-time.
 */
export function computeReadiness(issues, now = new Date()) {
  const total = issues.length;
  const done = issues.filter(isDone);
  const open = issues.filter((i) => !isDone(i));
  const blocked = open.filter(isBlocked);
  const unestimated = open.filter((i) => i.points === null);
  const unassigned = open.filter((i) => !i.assignee);
  const overdue = open.filter((i) => i.duedate && new Date(i.duedate) < now);

  let score = 0;
  const reasons = [];
  if (total === 0) {
    return { total, done: 0, open: 0, blocked: 0, unestimated: 0, unassigned: 0, overdue: 0, score: 0, band: 'No data', reasons: ['No issues found for this scope.'] };
  }
  const doneRatio = done.length / total;
  score += doneRatio * 60;
  const blockedRatio = blocked.length / total;
  score += (1 - blockedRatio) * 15;
  const unestRatio = unestimated.length / open.length || 0;
  score += (1 - unestRatio) * 10;
  const overdueRatio = overdue.length / total;
  score += (1 - overdueRatio) * 15;
  score = Math.round(Math.max(0, Math.min(100, score)));

  if (blocked.length > 0) reasons.push(`${blocked.length} open issue(s) blocked by unfinished work.`);
  if (overdue.length > 0) reasons.push(`${overdue.length} open issue(s) past their due date.`);
  if (unestimated.length > 0) reasons.push(`${unestimated.length} open issue(s) have no story-point estimate.`);
  if (unassigned.length > 0) reasons.push(`${unassigned.length} open issue(s) have no assignee.`);
  if (doneRatio >= 1) reasons.push('All issues in scope are done.');
  if (reasons.length === 0) reasons.push('No blockers, overdue items, or missing estimates.');

  const band = score >= 80 ? 'On track' : score >= 55 ? 'At risk' : 'Off track';
  return { total, done: done.length, open: open.length, blocked: blocked.length, unestimated: unestimated.length, unassigned: unassigned.length, overdue: overdue.length, score, band, reasons };
}

/**
 * Blocker chains: for every blocked open issue, walk up through its blockers
 * (within the fetched set) to find the root blocker and the chain depth.
 * Also detects cycles (A blocks B blocks A).
 */
export function findBlockerChains(issues) {
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const chains = [];
  const cycles = [];

  for (const issue of issues) {
    if (isDone(issue)) continue;
    const openBlockers = blockersOf(issue).filter((b) => !b.done);
    if (openBlockers.length === 0) continue;
    // Walk the longest chain from this issue upward.
    const visited = new Set([issue.key]);
    let current = issue;
    let depth = 0;
    let root = null;
    let cycle = false;
    while (true) {
      const next = blockersOf(current).filter((b) => !b.done && byKey.has(b.key));
      if (next.length === 0) { root = current; break; }
      const step = next.map((b) => byKey.get(b.key)).sort((a, b) => (isDone(a) ? 1 : 0) - (isDone(b) ? 1 : 0))[0];
      if (visited.has(step.key)) { cycle = true; root = step; break; }
      visited.add(step.key);
      current = step;
      depth += 1;
      if (depth > 50) break; // safety valve
    }
    chains.push({ key: issue.key, summary: issue.summary, status: issue.status, depth, rootBlocker: root ? root.key : null, rootSummary: root ? root.summary : null, rootAssignee: root ? root.assignee : null, blockedBy: openBlockers.map((b) => b.key), cycle });
    if (cycle) cycles.push({ key: issue.key, cycleWith: root ? root.key : null });
  }

  chains.sort((a, b) => b.depth - a.depth || a.key.localeCompare(b.key));
  return { chains, cycles };
}

/** Open issues not updated in the last `days` days. */
export function findStale(issues, now = new Date(), days = STALE_DAYS) {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  return issues
    .filter((i) => !isDone(i) && i.updated && new Date(i.updated).getTime() < cutoff)
    .map((i) => ({ key: i.key, summary: i.summary, status: i.status, assignee: i.assignee, daysStale: Math.floor((now.getTime() - new Date(i.updated).getTime()) / (24 * 60 * 60 * 1000)) }))
    .sort((a, b) => b.daysStale - a.daysStale);
}

/** Open workload per assignee, flagging overload. */
export function workloadByAssignee(issues) {
  const map = new Map();
  for (const issue of issues) {
    if (isDone(issue)) continue;
    const name = issue.assignee || 'Unassigned';
    const entry = map.get(name) || { assignee: name, open: 0, points: 0, blocked: 0, keys: [] };
    entry.open += 1;
    entry.points += issue.points || 0;
    if (isBlocked(issue)) entry.blocked += 1;
    entry.keys.push(issue.key);
    map.set(name, entry);
  }
  return [...map.values()]
    .map((e) => ({ ...e, overloaded: e.open > OVERLOADED_OPEN_ISSUES || e.points > OVERLOADED_POINTS }))
    .sort((a, b) => b.open - a.open || b.points - a.points);
}

/** Standup digest: what moved in the last 24h, what's blocked, what's stale. */
export function standupDigest(issues, now = new Date()) {
  const dayAgo = now.getTime() - 24 * 60 * 60 * 1000;
  const completed = issues.filter((i) => isDone(i) && i.updated && new Date(i.updated).getTime() >= dayAgo);
  const inProgress = issues.filter((i) => !isDone(i) && i.statusCategory === 'indeterminate');
  const blocked = issues.filter((i) => !isDone(i) && isBlocked(i));
  const stale = findStale(issues, now);
  const byAssignee = {};
  for (const i of issues.filter((x) => !isDone(x))) {
    const name = i.assignee || 'Unassigned';
    (byAssignee[name] = byAssignee[name] || []).push({ key: i.key, summary: i.summary, status: i.status, blocked: isBlocked(i) });
  }
  return {
    generatedAt: now.toISOString(),
    completed24h: completed.map((i) => ({ key: i.key, summary: i.summary, assignee: i.assignee })),
    inProgress: inProgress.map((i) => ({ key: i.key, summary: i.summary, assignee: i.assignee })),
    blocked: blocked.map((i) => ({ key: i.key, summary: i.summary, assignee: i.assignee, blockedBy: blockersOf(i).map((b) => b.key) })),
    stale,
    byAssignee,
  };
}

/** Risk flags for a single issue (issue-panel view). */
export function issueRisk(issue, allIssues) {
  const flags = [];
  const byKey = new Map(allIssues.map((i) => [i.key, i]));
  if (isBlocked(issue)) {
    const names = blockersOf(issue).filter((b) => !b.done).map((b) => b.key).join(', ');
    flags.push({ level: 'high', text: `Blocked by unfinished work: ${names}` });
  }
  const dependents = (allIssues || []).filter((o) => o.key !== issue.key && blockersOf(o).some((b) => b.key === issue.key && !isDone(o)));
  if (dependents.length > 0) flags.push({ level: 'medium', text: `Blocks ${dependents.length} other issue(s): ${dependents.map((d) => d.key).join(', ')}` });
  if (!isDone(issue) && !issue.assignee) flags.push({ level: 'medium', text: 'No assignee.' });
  if (!isDone(issue) && issue.points === null) flags.push({ level: 'low', text: 'No story-point estimate.' });
  if (!isDone(issue) && issue.duedate && new Date(issue.duedate) < new Date()) flags.push({ level: 'high', text: `Overdue since ${issue.duedate}.` });
  if (!isDone(issue) && issue.updated) {
    const days = Math.floor((Date.now() - new Date(issue.updated).getTime()) / (24 * 60 * 60 * 1000));
    if (days >= STALE_DAYS) flags.push({ level: 'low', text: `No update in ${days} days (stale).` });
  }
  if (flags.length === 0) flags.push({ level: 'none', text: isDone(issue) ? 'Done — no open risks.' : 'No risks detected.' });
  return { key: issue.key, summary: issue.summary, status: issue.status, flags, dependents: dependents.map((d) => d.key) };
}
