import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function checkBpmnWorkflow(terminal, workspace) {
  await terminal.enter('/analytics');
  await terminal.until(/Create demo event log/);
  terminal.write('\x04');
  await terminal.until(/› Build BPMN locally/);
  terminal.write('\r');
  await terminal.until(t => ['BPMN diagram saved', 'service-requests.bpmn', '8 cases · 34 events'].every(label => t.screen.text().includes(label)));
  const xml = await readFile(join(workspace, 'service-requests.bpmn'), 'utf8');
  assert.match(xml, /<bpmndi:BPMNDiagram /);
  assert.match(xml, /<bpmn:exclusiveGateway /);
  for (let i = 0; i < 3; i++) { terminal.write('\x1b'); await delay(180); }
  await terminal.enter('/project');
  await terminal.until(/Business process \(BPMN\) ·/);
  terminal.write('\t'); await delay(150); terminal.write('\t'); await delay(150); terminal.write('\r');
  await terminal.until(t => ['Diagram: service-requests.bpmn', 'Most frequent observed routes'].every(label => t.screen.text().includes(label)));
  terminal.write('\x1b'); await delay(150); terminal.write('\x1b'); await delay(150);
}
