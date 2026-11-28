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
  const [projects, setProjects] = useState([]);
  const [projectKey, setProjectKey] = useState('');
  const [userPicked, setUserPicked] = useState(false);
  const [versions, setVersions] = useState([]);
  const [version, setVersion] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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
    setLoading(true);
    setError('');
    setVersion('');
    invoke('getVersions', { projectKey })
      .then((v) => setVersions(v || []))
      .catch(() => setVersions([]));
    invoke('getReadiness', { projectKey, version: '' })
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setError(`Could not load readiness data: ${e.message || e}`); setLoading(false); });
  }, [projectKey]);

  const refresh = () => {
    if (!projectKey) return;
    setLoading(true);
    setError('');
    invoke('getReadiness', { projectKey, version })
      .then((d) => { setData(d); setLoading(false); })
      .catch((e) => { setError(`Could not load readiness data: ${e.message || e}`); setLoading(false); });
  };

  // NOTE: @forge/react Select is Atlaskit Select (react-select). onChange
  // receives the selected OPTION object { label, value } (or null), NOT a DOM
  // event — `e.target.value` is undefined and the selector silently did
  // nothing. `value` must also be the option object, not a plain string.
  const onVersionChange = (v) => {
    setVersion(v);
    setLoading(true);
    invoke('getReadiness', { projectKey, version: v })
      .then((d) => { setData(d); setLoading(false); })
      .catch((err) => { setError(`Could not load readiness data: ${err.message || err}`); setLoading(false); });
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
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
