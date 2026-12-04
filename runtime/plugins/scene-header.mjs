import { isMinimalUiMode } from '../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/minimalUiMode.js';

// Each illustration has a one-line signature for short terminals.
const ART = {
  project: {
    color: 'accent', mark: '__/\\_/\\___',
    lines: ['          /\\       _', '     /\\  /  \\   /\\/ \\', '____/  \\/    \\_/     \\__'],
  },
  assistant: {
    color: 'autoAccept', mark: '< ... />',
    lines: ['   .------------.      ', '   | ...  .-----+----. ', '   \'--v---|  ...  <  | ', '          \'------v---\' '],
  },
  analytics: {
    color: 'planMode', mark: '._.-^--^',
    lines: ['                 .--o', '         o--.   /', '   o----\'    \'-o'],
  },
};

export function SceneHeader({ React, ui, scene, title, subtitle, onSubtitleClick, expanded = false }) {
  const { createElement: h } = React;
  const { Box, Text } = ui;
  const minimal = isMinimalUiMode();
  const art = ART[scene];
  return h(Box, { flexShrink: 0, alignItems: 'center', gap: 1 },
    h(Box, { flexGrow: 1, flexBasis: 0, minWidth: 0, flexDirection: 'column' },
      h(Text, { wrap: 'truncate-end', bold: true },
        !minimal && h(Text, { color: ART[scene].color }, 'devneya / '), title),
      subtitle && h(Box, { onClick: onSubtitleClick },
        h(Text, { wrap: 'truncate-end', dimColor: !onSubtitleClick, color: onSubtitleClick ? 'suggestion' : undefined }, subtitle))),
    !minimal && h(Box, { flexShrink: 0, flexDirection: 'column' }, ...(expanded ? art.lines : [art.mark]).map((line, row) =>
      h(Text, { key: row, color: art.color, wrap: 'truncate-end' }, line))));
}
