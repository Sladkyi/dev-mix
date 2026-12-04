import { uiLabel } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/i18n.js';
import { dirname, isAbsolute } from 'node:path';
import { sameProject } from '../assistant/projects.mjs';
import { navigate, sceneRoute, scenes } from '../project/navigation.mjs';
import { displayText, listTables, previewTable } from './tables.mjs';
import { useWindowLayer } from '../../window-transition.mjs';
import { SceneHeader } from '../scene-header.mjs';
import { createDemoLog, exportProcess } from './bpmn.mjs';
import { saveResult } from './results.mjs';

const NOTES = { id: 'notes', label: 'Notes', example: 'Filters, assumptions, or other context' };
const PROCESS = {
  title: 'Business process (BPMN)',
  fields: [
    { id: 'caseId', label: 'Case ID', example: 'Auto · case_id / task_id' },
    { id: 'activity', label: 'Activity', example: 'Auto · activity / status' },
    { id: 'timestamp', label: 'Event time', example: 'Auto · timestamp / changed_at' },
  ],
};
const WORKFLOWS = [
  {
    title: 'Data quality', command: 'analytics-data-quality',
    fields: [{ id: 'keys', label: 'Key columns', example: 'order_id, customer_id' }, NOTES],
  },
  {
    title: 'KPI comparison', command: 'analytics-kpi',
    fields: [
      { id: 'metric', label: 'Metric', example: 'Conversion = orders / visits', required: true },
      { id: 'periods', label: 'Periods', example: 'November 2026 vs October 2026', required: true },
      NOTES,
    ],
  },
  {
    title: 'Decision brief', command: 'analytics-report',
    fields: [
      { id: 'audience', label: 'Audience', example: 'Product team', required: true },
      { id: 'decision', label: 'Decision', example: 'Where should we improve conversion?', required: true },
      NOTES,
    ],
  },
  PROCESS,
];

function nextIndex(index, delta, length) {
  return Math.max(0, Math.min(index + delta, length - 1));
}

function editLine(value, input, key, limit) {
  if (!key.isPasted && (key.backspace || key.delete)) return [...value].slice(0, -1).join('');
  return (value + displayText(input)).slice(0, limit);
}

function describeError(error, fallback) {
  return error instanceof Error && !error.code ? displayText(error.message) : fallback;
}

function previewColumns(table, width) {
  const count = table?.header ? Math.max(table.header.length, ...table.rows.map(row => row.length)) : 0;
  return { count, shown: Math.min(count, Math.max(1, Math.floor((width - 4) / 12))) };
}

function Preview({ React, ui, table, filename, width, maxRows, column, setColumn }) {
  const { createElement: h } = React;
  const { Box, Text } = ui;
  const line = (text, props) => h(Text, { wrap: 'truncate-end', ...props }, text);
  if (!filename) return line(uiLabel('Select a CSV or TSV file to preview it.'), { dimColor: true });
  if (!table) return line(uiLabel('Loading preview…'), { dimColor: true });
  if (table.error) return line(table.error, { color: 'error' });
  const { header, rows, more, clipped } = table;
  if (header.length === 0) return line(clipped ? uiLabel('No complete record in the preview range.') : uiLabel('This file is empty.'), { dimColor: true });

  const { count, shown } = previewColumns(table, width);
  const start = Math.min(column, count - shown);
  const cellWidth = Math.max(4, Math.floor((width - 4) / shown));
  const gridRow = (cells, label, heading) => h(Box, { key: label, height: 1 },
    h(Box, { width: 4, flexShrink: 0 }, line(label, { dimColor: true })),
    Array.from({ length: shown }, (_, index) => {
      const value = displayText(cells[start + index] ?? '');
      return h(Box, { key: index, width: cellWidth, paddingRight: 1, flexShrink: 0 },
        line(value || (heading ? `${uiLabel('Column')} ${start + index + 1}` : '—'), { bold: heading, dimColor: value === '' && !heading }));
    }));
  const shownRows = rows.slice(0, maxRows);
  return h(Box, { flexDirection: 'column' },
    gridRow(header, '#', true),
    shownRows.map((row, i) => gridRow(row, String(i + 1), false)),
    h(Box, { flexDirection: 'column', marginTop: 1 },
      line(uiLabel('{{rows}} rows · {{columns}} columns in preview').replace('{{rows}}', shownRows.length).replace('{{columns}}', count) + (more || clipped || shownRows.length < rows.length ? uiLabel(' · partial file') : ''), { dimColor: true }),
      count > shown && h(Box, { onClick: () => setColumn(start >= count - shown ? 0 : start + 1) },
        line(uiLabel('← → Columns {{range}} of {{count}}').replace('{{range}}', `${start + 1}–${start + shown}`).replace('{{count}}', count), { color: 'permission' }))));
}

export function AnalyticsScreen({ React, ui, channel, close, trackAnalysis }) {
  const { createElement: h, useEffect, useRef, useState } = React;
  const { Box, Text, InputCaret, ScrollBox, useInput, useTerminalSize } = ui;
  const { columns, rows } = useTerminalSize();
  const [route] = useState(() => sceneRoute(scenes.analytics));
  const selectedFile = sameProject(route?.workspace, channel.cwd) ? route.file : null;
  const [directory, setDirectory] = useState(() => selectedFile ? dirname(selectedFile) : '.');
  const [catalog, setCatalog] = useState(null);
  const [filter, setFilter] = useState('');
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState(null);
  const [column, setColumn] = useState(0);
  const [file, setFile] = useState(selectedFile);
  const [workflowIndex, setWorkflow] = useState(0);
  const [focus, setFocus] = useState(0);
  const [values, setValues] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState('');
  const [report, setReport] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const reportBox = useRef(null);
  const busy = useRef(false);
  const generation = useRef(channel.agentBindingGeneration);
  const workspace = channel.cwd;
  const changed = channel.agentBindingGeneration !== generation.current;
  const local = isAbsolute(workspace) && workspace === channel.displayCwd;
  const tooSmall = columns < 48 || rows < 17;
  const wide = columns >= 90;
  const leftWidth = wide ? Math.floor((columns - 5) * 0.39) : columns - 4;
  const rightWidth = wide ? columns - 5 - leftWidth : columns - 4;
  const fileList = catalog?.path === directory ? catalog : null;
  const matches = (fileList?.entries ?? []).filter(entry => entry.name === '..' || entry.name.toLowerCase().includes(filter.toLowerCase()));
  const highlighted = matches[index];
  const filename = file ?? (highlighted?.folder === false ? highlighted.path : null);
  const table = preview?.path === filename ? preview : null;
  const workflow = WORKFLOWS[workflowIndex];
  const field = workflow.fields[focus - 1];
  const runFocus = workflow.fields.length + 1;
  const view = changed || !local || tooSmall ? ['unavailable'] : report ? ['report', file]
    : file === null ? ['picker', directory] : ['form', file, workflowIndex];
  useWindowLayer('detail', ...view);

  useEffect(() => {
    if (!local || changed) return;
    let active = true;
    listTables(workspace, directory).then(
      result => { if (active) setCatalog({ path: directory, ...result }); },
      error => { if (active) setCatalog({ path: directory, error: describeError(error, uiLabel('Cannot read this directory.')) }); },
    );
    return () => { active = false; };
  }, [workspace, directory, local, changed, refresh]);

  useEffect(() => {
    setColumn(0);
    if (filename === null || !local || changed) return;
    let active = true;
    const timer = setTimeout(() => {
      previewTable(workspace, filename).then(
        result => { if (active) setPreview({ path: filename, ...result }); },
        error => { if (active) setPreview({ path: filename, error: describeError(error, uiLabel('Cannot read this table.')) }); },
      );
    }, 75);
    return () => { active = false; clearTimeout(timer); };
  }, [workspace, filename, local, changed]);

  function choose(entry) {
    if (!entry || busy.current) return;
    if (entry.folder) {
      setCatalog(null);
      setDirectory(entry.path);
      setFilter('');
      setIndex(0);
    } else if (table?.path === entry.path && !table.error) {
      setFile(entry.path);
      setFocus(0);
      setFailure('');
    }
  }

  async function loadDemo() {
    if (busy.current || changed || !local) return;
    busy.current = true;
    setFailure('');
    try {
      const path = await createDemoLog(workspace, directory);
      setRefresh(previous => previous + 1);
      setFile(path);
      setFilter('');
      setWorkflow(WORKFLOWS.indexOf(PROCESS));
      setValues(previous => ({ ...previous, caseId: '', activity: '', timestamp: '' }));
      setFocus(PROCESS.fields.length + 1);
    } catch (error) {
      setFailure(describeError(error, uiLabel('Could not create the demo CSV in this folder.')));
    } finally { busy.current = false; }
  }

  async function run() {
    if (busy.current || changed || !local || !file) return;
    if (workflow !== PROCESS && (!table || table.error)) {
      setFailure(table?.error ?? uiLabel('Wait for the table preview to load.'));
      return;
    }
    if (workflow !== PROCESS && (channel.working || channel.ready === false || channel.pending?.length)) {
      setFailure(uiLabel('Wait for the current session to be ready.'));
      return;
    }
    const missing = workflow.fields.find(item => item.required && !values[item.id]?.trim());
    if (missing) {
      setFailure(uiLabel('Complete the field «{{field}}».').replace('{{field}}', uiLabel(missing.label)));
      setFocus(workflow.fields.indexOf(missing) + 1);
      return;
    }
    const lines = [`Workspace table: ${JSON.stringify(file)}`];
    for (const { id, label } of workflow.fields) {
      if (values[id]?.trim()) lines.push(`${label}: ${values[id].trim()}`);
    }
    busy.current = true;
    setSubmitting(true);
    setFailure('');
    let cancelTracking;
    try {
      if (workflow === PROCESS) {
        const output = await exportProcess(workspace, file, values);
        setReport(output);
        try {
          saveResult({ kind: 'bpmn', workspace, file, workflow: workflow.title, sessionId: '',
            text: [`Diagram: ${output.path}`, '', ...output.lines].join('\n'), completedAt: Date.now() });
        } catch { setFailure(uiLabel('Diagram saved. Could not add it to the project result history.')); }
        return;
      }
      const rawInput = ` ${lines.join('\n')}`;
      cancelTracking = trackAnalysis({ rawInput, command: workflow.command, sessionId: channel.sessionId, workspace, file, workflow: workflow.title });
      const output = await channel.runExternalCommand(workflow.command, rawInput);
      if (output === '') close();
      else {
        cancelTracking();
        setFailure(output || uiLabel('This workflow is unavailable in the current session.'));
      }
    } catch (error) {
      cancelTracking?.();
      setFailure(describeError(error, workflow === PROCESS ? uiLabel('Could not read the log or write the BPMN file in its folder.') : uiLabel('Could not start the analysis.')));
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  }

  useInput((input, key, event) => {
    event.stopImmediatePropagation();
    if (busy.current) return;
    if (!key.isPasted && (key.escape || (key.ctrl && input === 'c'))) {
      if (report && !changed) { setReport(null); setFailure(''); return; }
      if (selectedFile && !changed && navigate(channel, scenes.project, { workspace, tab: 'files', directory })) return;
      if (file && !changed) { setFile(null); setFailure(''); }
      else close();
      return;
    }
    if (tooSmall || !local || changed) return;
    if (report) {
      if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
        reportBox.current?.scrollBy((key.upArrow || key.pageUp ? -1 : 1) * (key.pageUp || key.pageDown ? rows - 6 : 1));
      }
      return;
    }
    if (!file && !key.isPasted && key.ctrl && input === 'd') { void loadDemo(); return; }
    if (key.ctrl || key.meta || key.super) return;
    if (file === null) {
      if (key.upArrow || key.downArrow || key.wheelUp || key.wheelDown) {
        setIndex(previous => nextIndex(previous, key.upArrow || key.wheelUp ? -1 : 1, matches.length));
      } else if (key.leftArrow || key.rightArrow) {
        const { count, shown } = previewColumns(table, rightWidth);
        setColumn(previous => nextIndex(Math.min(previous, count - shown), key.leftArrow ? -1 : 1, count - shown + 1));
      } else if (key.return && !key.isPasted) choose(highlighted);
      else if (input || key.backspace || key.delete) {
        setFilter(previous => editLine(previous, input, key, 100));
        setIndex(0);
      }
    } else if (key.tab) {
      setFocus((focus + (key.shift ? runFocus : 1)) % (runFocus + 1));
    } else if (focus === 0 && (key.upArrow || key.downArrow)) {
      setWorkflow(previous => nextIndex(previous, key.upArrow ? -1 : 1, WORKFLOWS.length));
      setFailure('');
    } else if (key.return && !key.isPasted) {
      if (focus === runFocus) void run();
      else setFocus(focus + 1);
    } else if (field && (input || key.backspace || key.delete)) {
      setValues(previous => ({ ...previous, [field.id]: editLine(previous[field.id] ?? '', input, key, 500) }));
      setFailure('');
    }
  }, { prepend: true });

  const line = (text, props) => h(Text, { wrap: 'truncate-end', ...props }, text);
  const section = (title, ...children) => h(Box, { flexDirection: 'column' }, line(title, { bold: true, color: 'permission' }), ...children);
  const panel = (width, child) => h(Box, { width, flexDirection: 'column', flexShrink: 0 }, child);
  const frame = (...children) => h(Box, { flexDirection: 'column', paddingX: 2, paddingY: 1, width: '100%', height: rows },
    tooSmall ? line(uiLabel('Analytics workspace'), { bold: true }) : h(SceneHeader, { React, ui, scene: 'analytics', title: uiLabel('Analytics workspace'),
      expanded: wide && rows >= 24 }), ...children);

  if (changed || !local || tooSmall) {
    const message = changed ? uiLabel('The active session changed. Reopen Analytics.')
      : !local ? uiLabel('Analytics file browsing is available in local workspaces.')
        : uiLabel('Resize the terminal to at least 48 columns × 17 rows.');
    return frame(line(message), line(uiLabel('Esc Close'), { dimColor: true }));
  }

  if (report) return frame(line(uiLabel('BPMN diagram saved'), { bold: true, color: 'permission' }),
    h(ScrollBox, { ref: reportBox, flexDirection: 'column', minHeight: 0, flexGrow: 1 },
      h(Text, { bold: true }, displayText(report.path)),
      ...report.lines.map((value, i) => h(Text, { key: i }, displayText(value) || ' ')),
      failure && h(Text, { color: 'error' }, failure)),
    line(uiLabel('↑↓ Scroll · Esc Back'), { dimColor: true }));

  const previewBlock = maxRows => section(uiLabel('Table preview'),
    h(Preview, { React, ui, table, filename, width: rightWidth, maxRows, column, setColumn }));
  const layout = (left, right) => h(Box, { flexDirection: wide ? 'row' : 'column', gap: 1, marginTop: 1, flexGrow: 1 },
    panel(leftWidth, left), right && panel(rightWidth, right));

  if (file === null) {
    const visible = Math.min(10, Math.max(2, rows - (wide ? 10 : 17)));
    const start = Math.max(0, Math.min(index - Math.floor(visible / 2), matches.length - visible));
    const picker = section(uiLabel('Workspace files'),
      line(directory === '.' ? './' : `./${displayText(directory)}/`, { dimColor: true }),
      line(filter ? `${uiLabel('Filter')}  ${filter}` : uiLabel('Type to filter CSV and TSV files'), { dimColor: !filter }),
      fileList === null ? line(uiLabel('Loading files…'), { dimColor: true }) :
        fileList.error ? line(fileList.error, { color: 'error' }) : matches.length === 0 ? line(uiLabel('No matching files.'), { dimColor: true }) :
          matches.slice(start, start + visible).map((entry, offset) => {
            const selected = index === start + offset;
            return h(Box, { key: entry.path, onClick: () => selected ? choose(entry) : setIndex(start + offset), backgroundColor: selected ? 'toolCardBackground' : undefined },
              line(`${selected ? '›' : ' '} ${displayText(entry.name)}${entry.folder ? '/' : ''}`, { bold: selected, color: selected ? 'planMode' : undefined }));
          }),
      fileList?.limited && line(uiLabel('Showing files from the first 4,000 entries.'), { dimColor: true }));
    return frame(layout(picker, previewBlock(wide ? 5 : 2)),
      failure && h(Text, { color: 'error' }, failure),
      h(Box, { onClick: () => void loadDemo() }, line(uiLabel('Ctrl+D Create demo event log'), { color: 'permission' })),
      line(uiLabel('↑↓ Browse · Enter Open · Esc Close'), { dimColor: true }));
  }

  const form = section(uiLabel('Analysis type'),
    ...WORKFLOWS.map((item, i) => h(Box, { key: item.title, onClick: () => { if (!busy.current) { setWorkflow(i); setFocus(0); setFailure(''); } } },
      line(`${i === workflowIndex ? '●' : '○'} ${uiLabel(item.title)}`, { bold: i === workflowIndex, color: focus === 0 && i === workflowIndex ? 'permission' : undefined }))),
    h(Box, { flexDirection: 'column', marginTop: 1 }, ...workflow.fields.map((item, i) => {
      const active = focus === i + 1;
      const value = values[item.id] ?? '';
      const available = leftWidth - uiLabel(item.label).length - (item.required ? 6 : 5);
      const clipped = value.length > available ? `…${value.slice(1 - available)}` : value;
      return h(Box, { key: item.id, onClick: () => setFocus(i + 1) },
        line(`${active ? '›' : ' '} ${uiLabel(item.label)}${item.required ? '*' : ''}  `, { bold: active, color: active ? 'permission' : undefined }),
        h(Text, { wrap: 'truncate-end', dimColor: !value }, clipped || uiLabel(item.example)),
        active && h(InputCaret, null, ' '));
    })),
    h(Box, { marginTop: 1, onClick: () => { setFocus(runFocus); void run(); } },
      line(submitting ? uiLabel('Working…') : `${focus === runFocus ? '›' : ' '} ${workflow === PROCESS ? uiLabel('Build BPMN locally') : uiLabel('Run analysis')}`, { bold: true, color: 'permission' })));

  return frame(line(`${uiLabel('File')}  ${displayText(file)}`, { dimColor: true }), layout(form, wide && previewBlock(5)),
    failure && h(Text, { color: 'error' }, displayText(failure)),
    line(uiLabel('Tab Fields · Enter Select / Run · Esc Back'), { dimColor: true }));
}
