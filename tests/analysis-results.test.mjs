import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAnalysisTracker, listResults } from '../runtime/plugins/analytics/results.mjs';

const text = value => ({ content: [{ type: 'text', text: value }] });

test('stores the last completed response from the matching analysis turn in its project', async t => {
  const root = await mkdtemp(join(tmpdir(), 'devneya-results-'));
  const previous = process.env.DEVNEYA_HOME;
  process.env.DEVNEYA_HOME = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.DEVNEYA_HOME;
    else process.env.DEVNEYA_HOME = previous;
    await rm(root, { force: true, recursive: true });
  });
  const tracker = createAnalysisTracker();
  const workspace = join(root, 'first');
  const request = { sessionId: 'original', workspace, command: 'analytics-kpi', rawInput: ' Workspace table: "metrics.csv"', file: 'metrics.csv', workflow: 'KPI comparison' };
  const send = (type, data, session = request.sessionId) => tracker.observe(session, { type, data, time: 1796124705000 });
  tracker.begin(request);
  send('turn/start', { turn: 8 });
  send('user/message', text('/analytics-kpi Workspace table: "metrics.csv"'));
  send('assistant/message', { turn: 8, message: text('Inspecting the data.') });
  send('assistant/message', { turn: 8, message: text('Conversion rose by 3 points.') });
  send('turn/end', { turn: 8, reason: { kind: 'completed' } }, 'other-session');
  assert.deepEqual((await listResults(workspace)).results, []);
  send('turn/end', { turn: 8, reason: { kind: 'completed' } });
  const { results } = await listResults(workspace);
  assert.equal(results.length, 1);
  assert.equal(results[0].text, 'Conversion rose by 3 points.');
  assert.equal(results[0].sessionId, request.sessionId);
  assert.deepEqual((await listResults(join(root, 'other'))).results, []);

  tracker.begin(request);
  send('turn/start', { turn: 9 });
  send('user/message', text('/analytics-kpi Workspace table: "metrics.csv"'));
  send('assistant/message', { turn: 9, message: text('Partial'), interrupted: true });
  send('turn/end', { turn: 9, reason: { kind: 'interrupted' } });
  tracker.begin(request);
  send('turn/start', { turn: 10 });
  send('user/message', text('An unrelated chat prompt.'));
  send('assistant/message', { turn: 10, message: text('Unrelated answer') });
  send('turn/end', { turn: 10, reason: { kind: 'completed' } });
  assert.equal((await listResults(workspace)).results.length, 1);
});
