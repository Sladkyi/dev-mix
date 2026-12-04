import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { applyReport, readWorkflow, selectStep, startWorkflow, submitWorkflow, visibleAnswer } from '../runtime/plugins/assistant/workflows.mjs';

test('requires a literal workspace source before enabling a defect draft', async t => {
  const project = await mkdtemp(join(tmpdir(), 'devneya-workflow-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await writeFile(join(project, 'requirements.md'), '# Comments\nA proposal requires a subject and a body.\n');
  const source = { path: 'requirements.md', line: 2, quote: 'A proposal requires a subject and a body.' };
  const report = { type: 'diagnosis', status: 'confirmed', expected: 'The subject is required.', observed: 'An empty subject was accepted.', source };
  const confirmed = applyReport({ mode: 'bug' }, report, project);
  assert.equal(confirmed.diagnosis.status, 'confirmed');
  const invented = applyReport({ mode: 'bug' }, { ...report, source: { ...source, quote: 'Saving always succeeds.' } }, project);
  assert.equal(invented.diagnosis.status, 'unclear');
  const outside = applyReport({ mode: 'bug' }, { ...report, source: { ...source, path: '../requirements.md' } }, project);
  assert.equal(outside.diagnosis.status, 'unclear');
  const actions = [];
  const channel = { cwd: project, sessionId: 'bug', attachContext: entry => actions.push(entry), submit: text => actions.push(text) };
  assert.throws(() => submitWorkflow(channel, invented, 'Draft the ticket.', undefined, true), /подтвердите/);
  submitWorkflow(channel, confirmed, 'Draft the ticket.', undefined, true);
  assert.match(actions[0].content, /Заголовок.*Фактический результат/);
  assert.equal(actions[1], 'Draft the ticket.');
});

test('keeps test observations bound to the selected step and lets the user reopen a step', async t => {
  const root = await mkdtemp(join(tmpdir(), 'devneya-workflow-'));
  const home = process.env.DEVNEYA_HOME;
  process.env.DEVNEYA_HOME = root;
  t.after(async () => {
    if (home === undefined) delete process.env.DEVNEYA_HOME;
    else process.env.DEVNEYA_HOME = home;
    await rm(root, { recursive: true, force: true });
  });
  const project = join(root, 'project');
  await mkdir(project);
  const quote = 'Saving requires the subject.';
  await writeFile(join(project, 'requirements.md'), `${quote}\n`);
  const item = { action: 'Save without a subject.', expected: 'The dialog remains open.', source: { path: 'requirements.md', line: 1, quote } };
  const fresh = startWorkflow('test-case', 'test');
  assert.deepEqual(readWorkflow('test-case'), { mode: 'test' });
  const checklist = applyReport(fresh, { type: 'checklist', steps: [item, item] }, project);
  assert.equal(checklist.active, 0);
  const observation = { type: 'observation', step: 1, outcome: 'pass', observed: 'The dialog stayed open.' };
  assert.equal(applyReport(checklist, observation, project, 1), checklist);
  const partial = applyReport(checklist, { ...observation, outcome: 'unclear' }, project, 0);
  assert.equal(partial.active, 0);
  assert.equal(partial.steps[0].outcome, 'unclear');
  const passed = applyReport(checklist, observation, project, 0);
  assert.equal(passed.active, 1);
  assert.equal(passed.steps[0].outcome, 'pass');
  assert.deepEqual(selectStep('test-case', 999), { mode: 'test' });
  assert.equal(visibleAnswer('Review complete.\n\n```nii-workflow\n{"type":"observation"}\n```'), 'Review complete.');
});
