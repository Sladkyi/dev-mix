import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDemoLog, exportProcess, renderBpmn } from '../runtime/plugins/analytics/bpmn.mjs';
import { discoverProcess, processSummary } from '../runtime/plugins/analytics/process-log.mjs';
import { readEventLog } from '../runtime/plugins/analytics/tables.mjs';

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'devneya-bpmn-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const header = ['case_id', 'activity', 'timestamp'];
const time = '2026-03-01T10:00:00Z';

test('bundled demo reproduces three routes, the return loop and the longest median gap', async t => {
  const root = await workspace(t);
  const file = await createDemoLog(root, '.');
  const original = await readFile(join(root, file));
  assert.equal(await createDemoLog(root, '.'), 'service-requests-2.csv');
  const model = discoverProcess(await readEventLog(root, file));
  assert.deepEqual([model.cases, model.events, model.variants, model.repeated], [8, 34, 3, 2]);
  assert.deepEqual(model.topRoutes.map(v => v.count), [4, 2, 2]);
  assert.equal(model.medianElapsed, 117.5 * 60000);
  assert(processSummary(model).some(line => line.includes('Уточнение → Проверка · 5 h (2 transitions)')));
  const exports = await Promise.all([exportProcess(root, file), exportProcess(root, file)]);
  assert.deepEqual(exports.map(output => output.path).sort(), ['service-requests-2.bpmn', 'service-requests.bpmn']);
  assert.deepEqual(await readFile(join(root, file)), original);
  const diagram = await readFile(join(root, exports[0].path), 'utf8');
  assert.equal(diagram, renderBpmn(model));
  const ids = [...diagram.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  const unique = new Set(ids);
  assert.equal(ids.length, unique.size);
  for (const [, ref] of diagram.matchAll(/(?:sourceRef|targetRef|bpmnElement)="([^"]+)"/g)) assert(unique.has(ref), ref);
  assert.equal((diagram.match(/<bpmn:task /g) ?? []).length, 6);
  assert.equal((diagram.match(/<bpmndi:BPMNShape /g) ?? []).length, (diagram.match(/<bpmn:(task|exclusiveGateway|startEvent|endEvent) /g) ?? []).length);
  assert.equal((diagram.match(/<bpmndi:BPMNEdge /g) ?? []).length, (diagram.match(/<bpmn:sequenceFlow /g) ?? []).length);
  assert.match(diagram, /gatewayDirection="Diverging"/);
  assert.match(diagram, /gatewayDirection="Converging"/);
});

test('maps custom TSV headers, orders offset timestamps within cases, and retains tied events in file order', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'export.tsv'), '\uFEFFкарточка\tшаг\tмомент\r\n' + [
    '1\t"Review & ""clarify"" <again>"\t2026-03-01T12:00:00+02:00',
    '2\tSingle\t2026-03-01T11:00:00Z',
    '1\tFirst\t2026-03-01T13:00:00+04:00',
    '1\tFirst\t2026-03-01T13:00:00+04:00',
  ].join('\n'));
  const model = discoverProcess(await readEventLog(root, 'export.tsv'), { caseId: 'карточка', activity: 'шаг', timestamp: 'момент' });
  assert.equal(model.cases, 2);
  assert.equal(model.ties, 1);
  assert.equal(model.medianElapsed, 1800000);
  assert.deepEqual(model.topRoutes[0].route, ['Task_3', 'Task_3', 'Task_1']);
  assert(!model.edges.some(edge => edge.source === 'Task_1' && edge.target === 'Task_2'));
  const xml = renderBpmn(model);
  assert.match(xml, /name="Review &amp; &quot;clarify&quot; &lt;again&gt;"/);
  assert.match(xml, /sourceRef="Split_Task_3" targetRef="Join_Task_3"/);
});

test('explains invalid histories and never exports a partial diagram', async t => {
  const root = await workspace(t);
  const file = join(root, 'bad.csv');
  const examples = [
    ['case_id,task_id,activity,timestamp\n', /one case_id column/],
    [header.join(',') + '\n', /no events/],
    [`case_id;status;changed_at\nA;;${time}`, /Record 2 needs a case ID and an activity/],
    [`case_id;status;changed_at\nA;Open;${time}\nB;New`, /Record 3 has 2 columns/],
    [`case_id;status;changed_at\nA;"Open;${time}`, /Incomplete quoted field/],
    [`case_id;status;changed_at\nA;"Open"x;${time}`, /Invalid quoting/],
    [`case_id,status,changed_at\nA,Open,2026-02-30T08:00:00Z`, /Record 2 needs an ISO timestamp/],
    [`case_id,status,changed_at\nA,Open,2026-03-01T08:00:00`, /with a time zone/],
    ['x'.repeat(4 * 1024 * 1024 + 1), /4 MiB/],
    [`case_id,status,changed_at\n${('A,Open,' + time + '\n').repeat(50001)}`, /50,000 events/],
  ];
  for (const [contents, reason] of examples) {
    await writeFile(file, contents);
    await assert.rejects(exportProcess(root, 'bad.csv'), reason);
  }
  assert.deepEqual(await readdir(root), ['bad.csv']);
});

test('reads observations beyond the preview and confines both input and demo output to the workspace', async t => {
  const root = await workspace(t);
  const dir = join(root, 'work');
  await mkdir(dir);
  const log = 'task_id;status;changed_at;note\n' +
    `A;Open;${time};"${'x'.repeat(70 * 1024)}"\nA;Done;2026-03-02T10:00:00Z;ok\n`;
  await writeFile(join(dir, 'log.csv'), log);
  const result = await exportProcess(dir, 'log.csv');
  assert(result.lines.some(line => line.includes('Open → Done')));
  await assert.rejects(exportProcess(dir, '../external.csv'), /inside the workspace/);
  await assert.rejects(createDemoLog(dir, '..'), /inside the workspace/);
  if (process.platform !== 'win32') {
    await symlink(root, join(dir, 'outside'));
    await assert.rejects(createDemoLog(dir, 'outside'), /directly inside/);
  }
});
