import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { displayText, listTables, previewTable } from '../runtime/plugins/analytics/tables.mjs';

test('previews quoted CSV records and detects TSV and semicolon separators', async t => {
  const root = await mkdtemp(join(tmpdir(), 'devneya-tables-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'results.csv'), '\uFEFFid,note\r\n1,"one, two"\r\n2,"text\nwith ""quotes"""\r\n3,');
  await writeFile(join(root, 'export.csv'), 'group;amount\nNorth;"1,25"\n');
  await writeFile(join(root, 'results.tsv'), 'id\tamount\na\t\nb\t5');
  const csv = await previewTable(root, 'results.csv');
  assert.deepEqual(csv.header, ['id', 'note']);
  assert.deepEqual(csv.rows, [['1', 'one, two'], ['2', 'text\nwith "quotes"'], ['3', '']]);
  assert.deepEqual((await previewTable(root, 'export.csv')).rows, [['North', '1,25']]);
  assert.deepEqual((await previewTable(root, 'results.tsv')).rows, [['a', ''], ['b', '5']]);
  assert.equal(displayText('a\r\nb\u001b\u202e'), 'a  b  ');
});

test('bounds the preview and discards a record cut off at the read limit', async t => {
  const root = await mkdtemp(join(tmpdir(), 'devneya-tables-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'large.csv'), `id,note\n1,ok\n2,"${'x'.repeat(70 * 1024)}"\n`);
  const large = await previewTable(root, 'large.csv');
  assert.deepEqual(large.rows, [['1', 'ok']]);
  assert.equal(large.clipped, true);
  await writeFile(join(root, 'many.csv'), 'id\n1\n2\n3\n4\n5\n6');
  const many = await previewTable(root, 'many.csv');
  assert.equal(many.rows.length, 5);
  assert.equal(many.more, true);
  await writeFile(join(root, 'binary.csv'), Buffer.from([0xff, 0x00]));
  await assert.rejects(previewTable(root, 'binary.csv'), /UTF-8/);
});

test('lists table files and rejects attempts to browse outside the workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'devneya-tables-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace');
  await mkdir(join(workspace, 'data'), { recursive: true });
  await writeFile(join(workspace, 'data', 'metrics.CSV'), 'metric\n42');
  await writeFile(join(workspace, 'data', 'notes.txt'), 'notes');
  await writeFile(join(root, 'external.csv'), 'private');
  if (process.platform !== 'win32') {
    await symlink(join(root, 'external.csv'), join(workspace, 'data', 'link.csv'));
    await assert.rejects(previewTable(workspace, join('data', 'link.csv')), /directly inside/);
  }
  assert.deepEqual((await listTables(workspace, 'data')).entries.map(entry => entry.name), ['..', 'metrics.CSV']);
  await assert.rejects(previewTable(workspace, join('..', 'external.csv')), /inside the workspace/);
  await assert.rejects(listTables(workspace, '..'), /inside the workspace/);
});
