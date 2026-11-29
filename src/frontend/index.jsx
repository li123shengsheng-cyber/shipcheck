/**
 * ShipCheck — Jira project page (UI Kit 2).
 * Release-readiness score, blocker chains, stale work, workload, standup digest.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Lozenge, ProgressBar,
  SectionMessage, Select, Spinner, Stack, Text,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { useProductContext } from '@forge/react';

const bandAppearance = (band) =>
  band === 'On track' ? 'success' : band === 'At risk' ? 'warning' : band === 'Off track' ? 'removed' : 'default';

const App = () => {
  const context = useProductContext();
  // Project key for the page this app was opened from. useProductContext can
  // return undefined on the first render, so this is applied by a watching
  // effect below (same pattern as the issue panel), not only at mount.
  const contextProjectKey = context?.extension?.project?.key || context?.extension?.projectKey || '';
  // The site's cloud ID (for Teamwork Graph ARIs) comes from the product
  // context; the backend falls back to its own invocation context and to
  // getAppContext(), so a missing frontend cloudId never breaks the graph.
  const cloudId = context?.cloudId || '';
  // Gate the first readiness load on the product context being loaded:
  // useProductContext is undefined on the first render, and a load fired
  // before it arrives would send an empty cloudId. The effect below waits
  // for it; the backend's getAppContext fallback covers the rare case where
  // the context never carries a cloudId.
  const contextLoaded = context !== undefined;
  const [projects, setProjects] = useState([]);
  const [projectKey, setProjectKey] = useState('');
  const [userPicked, setUserPicked] = useState(false);
  const [versions, setVersions] = useState([]);
  const [version, setVersion] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const projectIdFor = (key) => (projects.find((p) => p.key === key) || {}).id || '';
  const loadReadiness = (key, ver) => {
    setLoading(true);
    setError('');
    invoke('getReadiness', { projectKey: key, version: ver, cloudId, projectId: projectIdFor(key) })
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setError(`Could not load readiness data: ${e.message || e}`); setLoading(false); });
  };

  useEffect(() => {
    invoke('getProjects').then((list) => {
      setProjects(list || []);
      if (list && list.length > 0) {
        // Default to the project this page was opened from (e.g. MOBL),
        // falling back to the first project in the list.
        const preferred = contextProjectKey && list.some((p) => p.key === contextProjectKey)
          ? contextProjectKey
          : list[0].key;
        setProjectKey(preferred);
      }
    }).catch((e) => setError(`Could not list projects: ${e.message || e}`));
  }, []);

  // Apply the context project once it arrives (it may be undefined on the
  // first render). Never overrides a project the user picked by hand.
  useEffect(() => {
    if (!userPicked && contextProjectKey && projects.length > 0
      && projects.some((p) => p.key === contextProjectKey) && projectKey !== contextProjectKey) {
      setProjectKey(contextProjectKey);
    }
  }, [contextProjectKey, projects]);

  useEffect(() => {
    if (!projectKey) return;
    if (!contextLoaded) return; // wait for the product context (cloudId) before the first load
    setVersion('');
    invoke('getVersions', { projectKey })
      .then((v) => setVersions(v || []))
      .catch(() => setVersions([]));
    loadReadiness(projectKey, '');
  }, [projectKey, contextLoaded]);

  const refresh = () => {
    if (!projectKey) return;
    loadReadiness(projectKey, version);
  };

  // NOTE: @forge/react Select is Atlaskit Select (react-select). onChange
  // receives the selected OPTION object { label, value } (or null), NOT a DOM
  // event — `e.target.value` is undefined and the selector silently did
  // nothing. `value` must also be the option object, not a plain string.
  const onVersionChange = (v) => {
    setVersion(v);
    loadReadiness(projectKey, v);
  };

  const projectOptions = (projects || []).map((p) => ({ label: `${p.name} (${p.key})`, value: p.key }));
  const selectedProject = projectOptions.find((o) => o.value === projectKey) || null;
  const versionOptions = [{ label: 'All versions', value: '' }, ...versions.map((v) => ({ label: v.name, value: v.name }))];
  const selectedVersion = versionOptions.find((o) => o.value === version) || versionOptions[0];

  const r = data?.readiness;
  return (
    <Stack space="space.200">
      <Heading size="large">ShipCheck — Release Readiness</Heading>
      <Text>Live readiness, dependency and workload signals for your release — computed from Jira data, no AI guesses.</Text>

      <Inline space="space.200" alignBlock="end">
        <Box>
          <Select
            label="Project"
            value={selectedProject}
            options={projectOptions}
            onChange={(opt) => { if (opt) { setUserPicked(true); setProjectKey(opt.value); } }}
          />
        </Box>
        <Box>
          <Select
            label="Fix version"
            value={selectedVersion}
            options={versionOptions}
            onChange={(opt) => onVersionChange(opt ? opt.value : '')}
          />
        </Box>
        <Button appearance="primary" onClick={refresh}>Refresh</Button>
      </Inline>

      {error && <SectionMessage title="Something went wrong" appearance="error"><Text>{error}</Text></SectionMessage>}
      {loading && <Spinner size="medium" label="Loading ShipCheck data" />}
      {!loading && r && (
        <Stack space="space.300">
          <Box>
            <Inline space="space.200" alignBlock="center">
              <Heading size="medium">Readiness: {r.score}/100</Heading>
              <Lozenge appearance={bandAppearance(r.band)}>{r.band}</Lozenge>
            </Inline>
            <ProgressBar value={r.score / 100} />
            <Text>{r.done} of {r.total} issues done · {r.blocked} blocked · {r.overdue} overdue · {r.unestimated} unestimated · {r.unassigned} unassigned</Text>
            {r.reasons.map((reason, i) => <Text key={i}>• {reason}</Text>)}
          </Box>

          <Heading size="medium">Blocked work ({data.blockers.chains.length})</Heading>
          {data.blockers.chains.length === 0
            ? <Text>Nothing is blocked. 🎉</Text>
            : (
              <DynamicTable
                head={{ cells: [{ key: 'issue', content: 'Issue' }, { key: 'depth', content: 'Chain' }, { key: 'root', content: 'Root blocker' }, { key: 'by', content: 'Blocked by' }] }}
                rows={data.blockers.chains.slice(0, 15).map((c) => ({
                  key: c.key,
                  cells: [
                    { content: `${c.key} — ${c.summary}` },
                    { content: `${c.depth} deep${c.cycle ? ' (cycle!)' : ''}` },
                    { content: c.rootBlocker ? `${c.rootBlocker}${c.rootAssignee ? ` (${c.rootAssignee})` : ''}` : '—' },
                    { content: c.blockedBy.join(', ') },
                  ],
                }))}
              />
            )}
          {data.blockers.cycles.length > 0 && (
            <SectionMessage title="Dependency cycle detected" appearance="warning">
              <Text>{data.blockers.cycles.map((c) => `${c.key} ↔ ${c.cycleWith}`).join('; ')} — circular blocks can never clear on their own.</Text>
            </SectionMessage>
          )}

          <Heading size="medium">Workload</Heading>
          {data.workload.length === 0
            ? <Text>No open work in scope.</Text>
            : (
              <DynamicTable
                head={{ cells: [{ key: 'who', content: 'Assignee' }, { key: 'open', content: 'Open' }, { key: 'pts', content: 'Points' }, { key: 'blocked', content: 'Blocked' }, { key: 'flag', content: '' }] }}
                rows={data.workload.map((w) => ({
                  key: w.assignee,
                  cells: [
                    { content: w.assignee },
                    { content: String(w.open) },
                    { content: String(w.points) },
                    { content: String(w.blocked) },
                    { content: w.overloaded ? '⚠ overloaded' : '' },
                  ],
                }))}
              />
            )}

          <Heading size="medium">Stale work ({data.stale.length})</Heading>
          {data.stale.length === 0
            ? <Text>No issue untouched for 7+ days.</Text>
            : data.stale.slice(0, 10).map((s) => <Text key={s.key}>• {s.key} — {s.summary} ({s.daysStale}d stale{s.assignee ? `, ${s.assignee}` : ''})</Text>)}

          <Heading size="medium">Standup digest — last 24 hours</Heading>
          <Text>✅ Completed: {data.digest.completed24h.length > 0 ? data.digest.completed24h.map((i) => i.key).join(', ') : 'none'}</Text>
          <Text>🚧 Blocked now: {data.digest.blocked.length > 0 ? data.digest.blocked.map((i) => `${i.key} (by ${i.blockedBy.join(', ')})`).join('; ') : 'none'}</Text>
          <Text>🔄 In progress: {data.digest.inProgress.length > 0 ? data.digest.inProgress.map((i) => i.key).join(', ') : 'none'}</Text>

          <Heading size="medium">Release context — Teamwork Graph</Heading>
          {renderGraphSection(data.graph)}
        </Stack>
      )}
    </Stack>
  );
};

// Teamwork Graph section: owning team, linked Confluence spaces (the
// release's documentation home), other projects the team owns, and — for the
// top blocked issues — linked goals, deployments and pull requests. Every
// state states its conclusion plainly (team found or not, deduction applied
// or not), and a graph error is shown discreetly instead of being swallowed.
const renderGraphSection = (graph) => {
  if (!graph || !graph.available) {
    return (
      <Stack space="space.100">
        <Text>Teamwork Graph data is not available for this site (the graph may not be enabled, or the app was not granted its graph scopes) — no deduction applied.</Text>
        {graph && graph.errors && graph.errors.length > 0 && (
          <Text>Graph note: {graph.errors.join(' | ')}</Text>
        )}
      </Stack>
    );
  }
  const teams = graph.teams || [];
  const spaces = graph.spaces || [];
  const confluence = spaces.filter((s) => s.kind === 'confluence');
  const otherProjects = spaces.filter((s) => s.kind === 'jira');
  const members = graph.members || [];
  const teamNames = teams.map((t) => t.displayName || t.id).join(', ');
  const issueKeys = Object.keys(graph.goalsByIssue || {})
    .concat(Object.keys(graph.deploymentsByIssue || {}), Object.keys(graph.pullRequestsByIssue || {}))
    .filter((k, i, a) => a.indexOf(k) === i);
  return (
    <Stack space="space.100">
      {teams.length === 0
        ? <Text>No owning team found for this project in Teamwork Graph — no deduction applied (the graph could not confirm an owning team).</Text>
        : (
          <Text>
            Team found: {teamNames}
            {members.length > 0 ? ` (${members.length} member${members.length === 1 ? '' : 's'}: ${members.map((m) => m.name || m.id).slice(0, 8).join(', ')})` : ''}
            {confluence.length === 0
              ? ' — no linked Confluence space, so the readiness score above already includes a −5 pt deduction.'
              : ' — documentation linked, no deduction.'}
          </Text>
        )}
      {confluence.length > 0 && (
        <Text>📄 Linked Confluence spaces: {confluence.map((s) => `${s.name || s.key}${s.key ? ` (${s.key})` : ''}`).join(', ')}</Text>
      )}
      {otherProjects.length > 0 && (
        <Text>🔗 Other projects owned by the team: {otherProjects.map((s) => `${s.name || s.key}${s.key ? ` (${s.key})` : ''}`).join(', ')}</Text>
      )}
      {graph.workItemCount !== null && graph.workItemCount !== undefined && (
        <Text>Teamwork Graph sees {graph.workItemCount} work item(s) in this project.</Text>
      )}
      {graph.errors && graph.errors.length > 0 && (
        <Text>Graph note: {graph.errors.join(' | ')}</Text>
      )}
      {issueKeys.length === 0
        ? <Text>No goals, deployments or pull requests linked to the top blocked issues in Teamwork Graph.</Text>
        : issueKeys.map((key) => {
          const goals = (graph.goalsByIssue[key] || []).map((g) => g.name || g.id);
          const deps = (graph.deploymentsByIssue[key] || []).map((d) => d.name || d.id);
          const prs = (graph.pullRequestsByIssue[key] || []).map((p) => p.name || p.id);
          if (goals.length === 0 && deps.length === 0 && prs.length === 0) return null;
          return (
            <Text key={key}>
              {key}
              {goals.length > 0 ? ` — goals: ${goals.join(', ')}` : ''}
              {deps.length > 0 ? ` — deployments: ${deps.join(', ')}` : ''}
              {prs.length > 0 ? ` — pull requests: ${prs.join(', ')}` : ''}
            </Text>
          );
        })}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
