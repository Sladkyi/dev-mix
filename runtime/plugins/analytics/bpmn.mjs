import { readFile } from 'node:fs/promises';
import { basename, dirname, extname } from 'node:path';
import { discoverProcess, processSummary } from './process-log.mjs';
import { readEventLog, writeWorkspaceCopy } from './tables.mjs';

function xml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

// Each column is one step farther from the start. Converging and diverging
// gateways sit immediately beside their activity, leaving a gutter for returns.
export function renderBpmn(model) {
  const incoming = new Map(model.nodes.map(node => [node.id, []]));
  const outgoing = new Map(model.nodes.map(node => [node.id, []]));
  for (const edge of model.edges) {
    incoming.get(edge.target).push(edge);
    outgoing.get(edge.source).push(edge);
  }
  const levels = new Map([['Start', 0]]);
  const queue = ['Start'];
  for (const id of queue) {
    for (const { target } of outgoing.get(id)) {
      if (target === 'End' || levels.has(target)) continue;
      levels.set(target, levels.get(id) + 1);
      queue.push(target);
    }
  }
  levels.set('End', Math.max(...levels.values()) + 1);
  const detours = model.edges.filter(({ source, target }) => levels.get(target) !== levels.get(source) + 1);
  const top = 88 + 22 * detours.length;
  const rows = new Map();
  const shapes = new Map();
  const flows = [];
  function shape(id, type, name, x, y, width, height, direction) {
    shapes.set(id, { id, type, name, x, y, width, height, direction });
  }
  function flow(source, target, points, count) {
    flows.push({ id: `Flow_${flows.length + 1}`, source, target, points, count });
  }
  for (const node of model.nodes) {
    const level = levels.get(node.id);
    const row = rows.get(level) ?? 0;
    rows.set(level, row + 1);
    const x = 170 + level * 390;
    const y = top + row * 140;
    const task = node.type === 'task';
    const width = task ? 150 : 36;
    shape(node.id, node.type, node.name, x, y, width, task ? 74 : 36);
    if (incoming.get(node.id).length > 1) {
      const id = 'Join_' + node.id;
      shape(id, 'exclusiveGateway', '', x - 120, y, 44, 44, 'Converging');
      flow(id, node.id, [[x - 98, y], [x - width / 2, y]]);
    }
    if (outgoing.get(node.id).length > 1) {
      const id = 'Split_' + node.id;
      shape(id, 'exclusiveGateway', '', x + 120, y, 44, 44, 'Diverging');
      flow(node.id, id, [[x + width / 2, y], [x + 98, y]]);
    }
  }
  let detour = 0;
  for (const { source, target, count } of model.edges) {
    const from = shapes.get('Split_' + source) ?? shapes.get(source);
    const to = shapes.get('Join_' + target) ?? shapes.get(target);
    const start = [from.x + from.width / 2, from.y];
    const end = [to.x - to.width / 2, to.y];
    const points = [start];
    if (levels.get(target) !== levels.get(source) + 1) {
      const lane = top - 65 - 22 * detour++;
      const exit = shapes.get(source).x + 160;
      const entry = shapes.get(target).x - 160;
      points.push([exit, from.y], [exit, lane], [entry, lane], [entry, to.y]);
    } else if (from.y !== to.y) {
      const middle = shapes.get(source).x + 195;
      points.push([middle, from.y], [middle, to.y]);
    }
    flow(from.id, to.id, [...points, end], count);
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_1" targetNamespace="urn:devneya:analytics">',
    '  <bpmn:process id="Process_1" name="Observed process" isExecutable="false">',
    '    <bpmn:documentation>Each task represents an observed activity. Sequence flows aggregate adjacent events within cases. Choices show observed alternatives. Boundaries mark the first and last observations in each case.</bpmn:documentation>',
  ];
  for (const node of shapes.values()) {
    const name = node.name ? ` name="${xml(node.name)}"` : '';
    const direction = node.direction ? ` gatewayDirection="${node.direction}"` : '';
    lines.push(`    <bpmn:${node.type} id="${node.id}"${name}${direction}/>`);
  }
  for (const edge of flows) {
    const tag = `    <bpmn:sequenceFlow id="${edge.id}" sourceRef="${edge.source}" targetRef="${edge.target}"`;
    lines.push(edge.count ? `${tag}><bpmn:documentation>Observed ${edge.count} times.</bpmn:documentation></bpmn:sequenceFlow>` : tag + '/>');
  }
  lines.push('  </bpmn:process>', '  <bpmndi:BPMNDiagram id="Diagram_1">', '    <bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">');
  for (const node of shapes.values()) {
    const marker = node.direction ? ' isMarkerVisible="true"' : '';
    lines.push(`      <bpmndi:BPMNShape id="Shape_${node.id}" bpmnElement="${node.id}"${marker}><dc:Bounds x="${node.x - node.width / 2}" y="${node.y - node.height / 2}" width="${node.width}" height="${node.height}"/></bpmndi:BPMNShape>`);
  }
  for (const edge of flows) {
    const path = edge.points.map(([x, y]) => `<di:waypoint x="${x}" y="${y}"/>`).join('');
    lines.push(`      <bpmndi:BPMNEdge id="Edge_${edge.id}" bpmnElement="${edge.id}">${path}</bpmndi:BPMNEdge>`);
  }
  lines.push('    </bpmndi:BPMNPlane>', '  </bpmndi:BPMNDiagram>', '</bpmn:definitions>', '');
  return lines.join('\n');
}

export async function exportProcess(workspace, file, mapping) {
  const model = discoverProcess(await readEventLog(workspace, file), mapping);
  const path = await writeWorkspaceCopy(workspace, dirname(file), basename(file, extname(file)), '.bpmn', renderBpmn(model));
  return { path, lines: processSummary(model) };
}

export async function createDemoLog(workspace, directory) {
  const sample = await readFile(new URL('./examples/service-requests.csv', import.meta.url));
  return writeWorkspaceCopy(workspace, directory, 'service-requests', '.csv', sample);
}
