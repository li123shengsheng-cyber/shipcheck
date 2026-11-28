/**
 * Unit tests for src/lib/analyze.js — run with: node --test test/analyze.test.js
 * Uses only node:test / node:assert, no dependencies, no Forge runtime.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeIssue, computeReadiness, findBlockerChains, findStale,
  workloadByAssignee, standupDigest, issueRisk, isBlocked,
} from '../src/lib/analyze.js';

const NOW = new Date('2026-11-28T10:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000).toISOString();

function raw(key, overrides = {}) {
  return {
    key,
    fields: {
      summary: `${key} summary`,
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      assignee: { displayName: 'Alice', accountId: 'a1' },
      priority: { name: 'Medium' },
      customfield_10016: 3,
      updated: daysAgo(1),
      created: daysAgo(10),
      duedate: null,
      fixVersions: [{ name: '1.0' }],
      issuelinks: [],
      labels: [],
      ...(overrides.fields || {}),
    },
  };
}
const norm = (list) => list.map(normalizeIssue);
const mkLink = (key) => ({ type: { inward: 'is blocked by', name: 'Blocks' }, inwardIssue: { key, fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } } });


test('computeReadiness: all done scores 100 / On track', () => {
  const issues = norm([raw('A-1', { fields: { status: { name: 'Done', statusCategory: { key: 'done' } } } })]);
  const r = computeReadiness(issues, NOW);
  assert.equal(r.score, 100);
  assert.equal(r.band, 'On track');
  assert.equal(r.done, 1);
});

test('computeReadiness: blocked + overdue + unestimated drag the score down', () => {
  const blocker = raw('A-1'); // open, blocks A-2
  const mkLink46 = (key) => ({ type: { inward: 'is blocked by', name: 'Blocks' }, inwardIssue: { key, fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } } });
  const blocked = raw('A-2', { fields: { customfield_10016: null, duedate: '2026-11-01', issuelinks: [mkLink46('A-1')] } });
  const r = computeReadiness(norm([blocker, blocked]), NOW);
  assert.equal(r.total, 2);
  assert.equal(r.blocked, 1);
  assert.equal(r.overdue, 1);
  assert.equal(r.unestimated, 1);
  assert.ok(r.score < 55, `expected low score, got ${r.score}`);
  assert.equal(r.band, 'Off track');
});

test('computeReadiness: empty scope returns No data', () => {
  const r = computeReadiness([], NOW);
  assert.equal(r.band, 'No data');
  assert.equal(r.score, 0);
});

test('findBlockerChains: walks A-3 -> A-2 -> A-1 to the root blocker', () => {
  const mkLink = (key) => ({ type: { inward: 'is blocked by', name: 'Blocks' }, inwardIssue: { key, fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } } });
  const a1 = raw('A-1');
  const a2 = raw('A-2', { fields: { issuelinks: [mkLink('A-1')] } });
  const a3 = raw('A-3', { fields: { issuelinks: [mkLink('A-2')] } });
  const { chains, cycles } = findBlockerChains(norm([a1, a2, a3]));
  assert.equal(cycles.length, 0);
  const c3 = chains.find((c) => c.key === 'A-3');
  assert.equal(c3.depth, 2);
  assert.equal(c3.rootBlocker, 'A-1');
});

test('findBlockerChains: detects a two-issue cycle', () => {
  const mkLink = (key) => ({ type: { inward: 'is blocked by', name: 'Blocks' }, inwardIssue: { key, fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } } });
  const a1 = raw('A-1', { fields: { issuelinks: [mkLink('A-2')] } });
  const a2 = raw('A-2', { fields: { issuelinks: [mkLink('A-1')] } });
  const { cycles } = findBlockerChains(norm([a1, a2]));
  assert.equal(cycles.length, 2);
});

test('findStale: flags issues untouched for 7+ days only', () => {
  const issues = norm([
    raw('A-1', { fields: { updated: daysAgo(10) } }),
    raw('A-2', { fields: { updated: daysAgo(2) } }),
    raw('A-3', { fields: { updated: daysAgo(9), status: { name: 'Done', statusCategory: { key: 'done' } } } }),
  ]);
  const stale = findStale(issues, NOW);
  assert.deepEqual(stale.map((s) => s.key), ['A-1']);
  assert.equal(stale[0].daysStale, 10);
});

test('workloadByAssignee: flags overload by count and by points', () => {
  const issues = [];
  for (let i = 1; i <= 6; i++) issues.push(raw(`A-${i}`, { fields: { assignee: { displayName: 'Alice', accountId: 'a1' } } }));
  issues.push(raw('B-1', { fields: { assignee: { displayName: 'Bob', accountId: 'b1' }, customfield_10016: 21 } }));
  const w = workloadByAssignee(norm(issues));
  assert.equal(w[0].assignee, 'Alice');
  assert.equal(w[0].overloaded, true);
  const bob = w.find((x) => x.assignee === 'Bob');
  assert.equal(bob.overloaded, true); // 21 points > 20
  assert.equal(bob.open, 1);
});

test('standupDigest: groups completed-24h, blocked and per-assignee work', () => {
  const doneNow = raw('A-1', { fields: { status: { name: 'Done', statusCategory: { key: 'done' } }, updated: daysAgo(0) } });
  const blocked = raw('A-2', { fields: { issuelinks: [mkLink('A-1')] } });
  const d = standupDigest(norm([doneNow, blocked]), NOW);
  assert.equal(d.completed24h.length, 1);
  assert.equal(d.blocked.length, 1);
  assert.equal(d.blocked[0].blockedBy[0], 'A-1');
  assert.equal(d.byAssignee.Alice.length, 1);
});

test('issueRisk: blocked, unassigned, overdue and dependent flags', () => {
  const mkLink = (key) => ({ type: { inward: 'is blocked by', name: 'Blocks' }, inwardIssue: { key, fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } } });
  const target = raw('A-1', { fields: { assignee: null, duedate: '2026-11-01', issuelinks: [mkLink('A-9')] } });
  // A-2 is blocked by A-1, so A-1 "blocks" A-2.
  const dep2 = raw('A-2', { fields: { issuelinks: [mkLink('A-1')] } });
  const all = norm([target, dep2]);
  const risk = issueRisk(all[0], all);
  const texts = risk.flags.map((f) => f.text).join(' | ');
  assert.ok(texts.includes('Blocked by'), texts);
  assert.ok(texts.includes('No assignee'), texts);
  assert.ok(texts.includes('Overdue'), texts);
  assert.ok(texts.includes('Blocks 1 other'), texts);
  assert.ok(isBlocked(all[0]));
  assert.ok(isBlocked(all[1])); // A-2 is blocked by open A-1
});
