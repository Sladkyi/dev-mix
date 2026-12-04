import { readableText } from './editor.mjs';
import { WORKFLOWS } from './workflows.mjs';

const verdicts = { confirmed: 'Ошибка подтверждена', expected: 'Соответствует постановке', unclear: 'Недостаточно данных' };
const marks = { pass: '✓', fail: '✗', unclear: '?' };

export function WorkflowPanel({ React, ui, state, onStep, onDraftBug, imageName }) {
  const { createElement: h } = React;
  const { Box, Text } = ui;
  const line = (value, props) => h(Text, { wrap: 'truncate-end', ...props }, readableText(value));
  const title = line(WORKFLOWS[state.mode].title, { bold: true, color: 'permission' });
  if (state.mode === 'question') return title;
  if (state.mode === 'bug') {
    const report = state.diagnosis;
    return h(Box, { flexDirection: 'column' }, title,
      line(report ? verdicts[report.status] : 'Сверка с исходной постановкой', { bold: !!report, dimColor: !report }),
      report?.source && line(`${report.source.path}:${report.source.line}`, { dimColor: true }),
      report?.status === 'confirmed' && h(Box, { onClick: onDraftBug }, line('Ctrl+B  Сформировать черновик ошибки', { color: 'permission' })));
  }
  const step = state.steps?.[state.active];
  return h(Box, { flexDirection: 'column' }, title,
    state.problem && line(state.problem, { color: 'warning' }),
    step && h(Box, { flexDirection: 'column' },
      h(Box, { gap: 1 }, ...state.steps.map((item, index) => h(Box, { key: index, onClick: () => onStep(index) },
        line(`${index + 1}${marks[item.outcome] ?? '·'}`, { bold: index === state.active, color: index === state.active ? 'permission' : undefined })))),
      h(Text, { wrap: 'wrap' }, `Шаг ${state.active + 1}. ${readableText(step.action)}`),
      h(Text, { wrap: 'wrap' }, `Ожидается: ${readableText(step.expected)}`),
      line(`${step.source.path}:${step.source.line}${step.observed ? ` · ${marks[step.outcome]} ${step.observed}` : ''}`, { dimColor: true }),
      line(imageName ? `Скриншот: ${imageName} · Enter отправить` : 'Ctrl+← / → шаги · /image путь к скриншоту', { dimColor: true })));
}
