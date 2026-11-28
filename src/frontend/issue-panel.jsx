/**
 * ShipCheck — Jira issue panel (UI Kit 2).
 * Risk flags for the issue on screen: blockers, dependents, overdue, stale.
 * Falls back to a manual key entry if the panel context has no issue key.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Lozenge, SectionMessage, Spinner, Stack, Text, Textfield,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { useProductContext } from '@forge/react';

const levelAppearance = (level) =>
  level === 'high' ? 'removed' : level === 'medium' ? 'warning' : level === 'low' ? 'new' : 'success';

const App = () => {
  const context = useProductContext();
  const contextKey = context?.extension?.issue?.key || '';
  const [issueKey, setIssueKey] = useState(contextKey);
  const [inputKey, setInputKey] = useState('');
  const [risk, setRisk] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (contextKey) setIssueKey(contextKey);
  }, [contextKey]);

  useEffect(() => {
    if (!issueKey) return;
    setLoading(true);
    setError('');
    invoke('getIssueRisk', { issueKey })
      .then((r) => { setRisk(r); setLoading(false); })
      .catch((e) => { setError(`Could not load risk data: ${e.message || e}`); setLoading(false); });
  }, [issueKey]);

  return (
    <Stack space="space.200">
      <Heading size="small">ShipCheck — issue risk</Heading>
      {!issueKey && (
        <Stack space="space.100">
          <Text>Open this panel from an issue, or enter an issue key:</Text>
          <Textfield value={inputKey} onChange={(e) => setInputKey(e.target.value)} placeholder="e.g. DEMO-123" />
          <Button appearance="primary" onClick={() => setIssueKey(inputKey.trim())} isDisabled={!inputKey.trim()}>Check issue</Button>
        </Stack>
      )}
      {error && <SectionMessage title="Something went wrong" appearance="error"><Text>{error}</Text></SectionMessage>}
      {loading && <Spinner size="small" label="Loading risk data" />}
      {!loading && risk && (
        <Stack space="space.100">
          <Text><strong>{risk.key}</strong> — {risk.summary} ({risk.status})</Text>
          {risk.flags.map((f, i) => (
            <Stack key={i} space="space.050">
              <Lozenge appearance={levelAppearance(f.level)}>{f.level === 'none' ? 'clear' : f.level}</Lozenge>
              <Text>{f.text}</Text>
            </Stack>
          ))}
          {risk.dependents.length > 0 && <Text>Shipping this unblocks: {risk.dependents.join(', ')}</Text>}
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(<App />);
