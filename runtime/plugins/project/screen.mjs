import { uiLabel } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/i18n.js';
import { basename, isAbsolute, sep } from 'node:path';
import { Markdown } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/components/Markdown.js';
import { useWindowLayer } from '../../window-transition.mjs';
import { listResults } from '../analytics/results.mjs';
import { listWorkspaceFiles } from '../analytics/tables.mjs';
import { readableText } from '../assistant/editor.mjs';
import { sameProject } from '../assistant/projects.mjs';
import { BRAND, startWorkflow, WORKFLOWS } from '../assistant/workflows.mjs';
import { navigate, sceneRoute, scenes } from './navigation.mjs';
import { SceneHeader } from '../scene-header.mjs';

const TABS = ['chats', 'files', 'results'];
const TITLES = { chats: 'Chats', files: 'Files', results: 'Analysis results' };
const MODES = ['question', 'bug', 'test'];
const SHORTCUTS = {
  question: { color: 'accent', hint: 'Ответ со ссылкой на документ' },
  bug: { color: 'autoAccept', hint: 'Сверка с требованиями' },
  test: { color: 'planMode', hint: 'Пошаговая проверка' },
};

export function ProjectScreen({ React, ui, channel, close }) {
  const { createElement: h, useEffect, useRef, useState } = React;
  const { Box, Text, ScrollBox, useInput, useTerminalSize } = ui;
  const { columns, rows } = useTerminalSize();
  const [route] = useState(() => sceneRoute(scenes.project));
  const [workspace, setWorkspace] = useState(() => route?.workspace ?? channel.cwd);
  const [tab, setTab] = useState(() => route?.tab ?? 'chats');
  const [directory, setDirectory] = useState(() => route?.directory ?? '.');
  const [positions, setPositions] = useState({});
  const [projectIndex, setProjectIndex] = useState(0);
  const [choosingProject, setChoosingProject] = useState(false);
  const [projects, setProjects] = useState([]);
  const [chats, setChats] = useState(null);
  const [files, setFiles] = useState(null);
  const [results, setResults] = useState(null);
  const [page, setPage] = useState(0);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const detail = useRef(null);
  const active = sameProject(workspace, channel.cwd);
  const wide = columns >= 102;
  const tooSmall = columns < 40 || rows < 13;
  const view = tooSmall ? ['compact'] : result ? ['result', result.id]
    : choosingProject ? ['chooser'] : [tab, tab === 'files' ? directory : tab === 'results' ? page : null];
  useWindowLayer('detail', workspace, ...view);

  useEffect(() => {
    let live = true;
    channel.listWorkspaceRegistry().then(value => { if (live) setProjects(value); }, () => {});
    const enriched = new Map();
    channel.listSessions(chat => {
      enriched.set(chat.id, chat);
      if (live) setChats(previous => previous?.items ? { items: previous.items.map(item => item.id === chat.id ? chat : item) } : previous);
    }).then(items => {
      if (live) setChats({ items: items.map(item => enriched.get(item.id) ?? item) });
    }, () => { if (live) setChats({ error: uiLabel('Could not load saved chats.') }); });
    return () => { live = false; };
  }, [channel.sessionId, channel.working]);

  useEffect(() => {
    let live = true;
    setFiles(null);
    if (isAbsolute(workspace)) {
      listWorkspaceFiles(workspace, directory).then(value => {
        if (live) setFiles({ ...value, workspace, directory });
      }, () => { if (live) setFiles({ workspace, directory, error: uiLabel('Could not read this folder.') }); });
    } else setFiles({ workspace, directory, error: uiLabel('Files are available in local projects.') });
    return () => { live = false; };
  }, [workspace, directory]);

  useEffect(() => {
    let live = true;
    setResults(null);
    listResults(workspace, page).then(value => {
      if (live) setResults({ ...value, workspace, page });
    }, () => { if (live) setResults({ workspace, page, error: uiLabel('Could not read analysis results.') }); });
    return () => { live = false; };
  }, [workspace, page, channel.working]);

  const projectList = sameProject(channel.cwd, workspace) && !projects.some(item => sameProject(item.path, channel.cwd))
    ? [{ id: channel.cwd, path: channel.cwd, title: basename(channel.cwd) || uiLabel('Current project') }, ...projects] : projects;
  const projectName = projectList.find(item => sameProject(item.path, workspace))?.title ?? (basename(workspace) || uiLabel('Current project'));
  const filePage = files?.workspace === workspace && files.directory === directory ? files : null;
  const resultPage = results?.workspace === workspace && results.page === page ? results : null;
  const savedChats = (chats?.items ?? []).filter(chat => sameProject(chat.cwd, workspace) && chat.kind.kind !== 'subagent'
    && chat.hasPrompt && (chat.id !== channel.sessionId || channel.olderHistory || channel.rows.some(row => row.kind === 'user' && !row.label)));
  const lists = {
    chats: [{ id: 'new-chat', title: uiLabel('+ New chat'), newChat: true }, ...savedChats.map(chat => ({
      id: chat.id, title: chat.id === channel.sessionId && channel.sessionTitle ? channel.sessionTitle : chat.title.text, chat,
    }))],
    files: (filePage?.entries ?? []).map(entry => ({
      id: entry.path, title: entry.folder ? `${entry.name}/` : `${entry.name}${entry.table ? '  ↗' : ''}`, entry,
    })),
    results: [
      ...(page > 0 ? [{ id: 'newer', title: uiLabel('‹ Newer results'), page: page - 1 }] : []),
      ...(resultPage?.results ?? []).map(item => ({ id: item.id, title: `${uiLabel(item.workflow)} · ${basename(item.file)}`, result: item })),
      ...(resultPage?.more ? [{ id: 'older', title: uiLabel('Older results ›'), page: page + 1 }] : []),
    ],
  };

  function move(section, index) {
    setPositions(previous => ({ ...previous, [section]: Math.max(0, Math.min(index, lists[section].length - 1)) }));
  }

  async function act(operation) {
    if (pending.current) return;
    if (channel.working || channel.ready === false) { setFailure(uiLabel('Wait for the current conversation to finish.')); return; }
    pending.current = true;
    setBusy(true);
    setFailure('');
    try { await operation(); }
    catch (error) { setFailure(error instanceof Error ? error.message : uiLabel('Project action failed.')); }
    finally { pending.current = false; setBusy(false); }
  }

  function openConversation(id, mode) {
    void act(async () => {
      if (id) {
        if (id !== channel.sessionId && !(await channel.resumeTo(id)).ok) throw new Error(uiLabel('Could not open this chat.'));
      } else if (active) {
        if (!await channel.newSession()) throw new Error(uiLabel('Could not start a new chat.'));
      } else {
        const target = await channel.resolveWorkspace(workspace);
        if (!target || !await channel.switchWorkspace(target)) throw new Error(uiLabel('Could not open this project.'));
      }
      if (mode) startWorkflow(channel.sessionId, mode);
      if (!navigate(channel, scenes.assistant, { project: true })) throw new Error(uiLabel('Could not open Assistant.'));
    });
  }

  function openTable(entry) {
    void act(async () => {
      let localPath = workspace;
      if (!active) {
        const target = await channel.resolveWorkspace(workspace);
        if (!target || target.kind !== 'local' || !await channel.switchWorkspace(target)) throw new Error(uiLabel('Could not open this project.'));
        localPath = target.cwd;
      }
      if (!navigate(channel, scenes.analytics, { workspace: localPath, file: entry.path })) throw new Error(uiLabel('Could not open Analytics.'));
    });
  }

  function pick(section, index) {
    if (pending.current) return;
    const item = lists[section][index];
    if (!item) return;
    setTab(section);
    move(section, index);
    setFailure('');
    if (section === 'chats') openConversation(item.chat?.id);
    if (section === 'files') {
      if (item.entry.folder) { setDirectory(item.entry.path); move(section, 0); }
      else if (item.entry.table) openTable(item.entry);
      else setFailure(uiLabel('Choose a CSV or TSV file to open in Analytics.'));
    }
    if (section === 'results') {
      if (item.result) setResult(item.result);
      else { setPage(item.page); move(section, 0); }
    }
  }

  function selectProject(path) {
    setWorkspace(path);
    setDirectory('.');
    setPage(0);
    setPositions({});
    setFailure('');
    setChoosingProject(false);
  }

  useInput((input, key, event) => {
    event.stopImmediatePropagation();
    if (pending.current || key.isPasted) return;
    if (key.escape) {
      if (result) setResult(null);
      else if (choosingProject) setChoosingProject(false);
      else close();
      return;
    }
    if (tooSmall) return;
    const enter = key.return || input === '\r';
    if (result) {
      if (enter && result.sessionId) openConversation(result.sessionId);
      else if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
        const amount = key.pageDown || key.pageUp ? rows - 7 : 1;
        detail.current?.scrollBy((key.upArrow || key.pageUp ? -1 : 1) * amount);
      }
      return;
    }
    if (choosingProject) {
      if (enter && projectList[projectIndex]) selectProject(projectList[projectIndex].path);
      else if (key.upArrow || key.downArrow) setProjectIndex(previous => Math.max(0, Math.min(projectList.length - 1, previous + (key.upArrow ? -1 : 1))));
      return;
    }
    if (key.ctrl && input === 'p') { setProjectIndex(0); setChoosingProject(true); }
    else if (key.ctrl && input === 'n') openConversation();
    else if (!key.ctrl && !key.meta && /^[123]$/u.test(input)) openConversation(undefined, MODES[Number(input) - 1]);
    else if (key.tab || key.leftArrow || key.rightArrow) {
      setTab(TABS[(TABS.indexOf(tab) + (key.shift || key.leftArrow ? 2 : 1)) % TABS.length]);
      setFailure('');
    } else if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
      const step = key.pageUp || key.pageDown ? Math.max(1, rows - 10) : 1;
      move(tab, (positions[tab] ?? 0) + (key.upArrow || key.pageUp ? -step : step));
    } else if (enter) pick(tab, Math.min(positions[tab] ?? 0, lists[tab].length - 1));
  }, { prepend: true });

  const line = (text, props) => h(Text, { wrap: 'truncate-end', ...props }, readableText(text));
  const action = (text, onClick) => h(Box, { onClick }, line(text, { color: 'permission', bold: true }));
  const roomy = columns >= 96 && rows >= 24;
  const stacked = columns < 80;
  const paddingY = rows >= 20 ? 1 : 0;
  const frame = (...children) => h(Box, { width: '100%', height: rows, paddingX: 2, paddingY, flexDirection: 'column' }, ...children);
  const header = (title, subtitle, onSubtitleClick) => h(SceneHeader, {
    React, ui, scene: 'project', title: readableText(title), subtitle: subtitle && readableText(subtitle), onSubtitleClick, expanded: roomy,
  });
  const status = failure ? line(failure, { color: 'error' }) : null;
  if (tooSmall) return frame(line(BRAND, { bold: true }), line(uiLabel('Resize terminal · Esc Back')));
  if (result) return frame(
    header(`${uiLabel(result.workflow)}  /  ${projectName}`, `${result.file} · ${new Date(result.completedAt).toLocaleString()}`),
    h(ScrollBox, { ref: detail, flexDirection: 'column', minHeight: 0, flexGrow: 1, marginTop: 1 },
      result.kind === 'bpmn' ? h(Text, null, readableText(result.text, true)) :
        h(Markdown, { inlineMathImages: false }, readableText(result.text, true)),
      result.truncated && line(uiLabel('Open the source chat for the full result.'), { dimColor: true })),
    status, result.sessionId ? action(uiLabel('Enter Open source chat · Esc Back'), () => openConversation(result.sessionId)) :
      action(uiLabel('Esc Back'), () => setResult(null)));

  if (choosingProject) {
    const count = rows - (roomy ? 7 : 6);
    const start = Math.max(0, Math.min(projectIndex - Math.floor(count / 2), projectList.length - count));
    return frame(header(uiLabel('Choose a project')),
      ...projectList.slice(start, start + count).map((item, index) => h(Box, { key: item.id, onClick: () => selectProject(item.path) },
        line(`${index + start === projectIndex ? '›' : ' '} ${item.title}`, { bold: index + start === projectIndex, color: index + start === projectIndex ? 'accent' : undefined }))),
      line(uiLabel('↑↓ Browse · Enter Open · Esc Back'), { dimColor: true }));
  }

  const headerRows = roomy ? 3 : 2;
  const shortcutRows = roomy ? 5 : stacked ? 3 : 1;
  const panelRows = rows - paddingY * 2 - headerRows - shortcutRows - (wide ? 0 : 1) - 2 - (failure ? 1 : 0);
  const panel = section => {
    const items = lists[section];
    const position = Math.min(positions[section] ?? 0, items.length - 1);
    const chosenResult = section === 'results' && section === tab ? items[position]?.result : undefined;
    const help = section === 'files' ? (filePage?.error ?? (filePage ? (filePage.limited ? uiLabel('First 4,000 entries') : !items.length ? uiLabel('No files in this folder') : rows >= 16 ? uiLabel('↗ Open in Analytics') : '') : uiLabel('Loading files…')))
      : section === 'results' ? (resultPage?.error ?? (resultPage?.incomplete ? uiLabel('Some results could not be read') : resultPage ? (!resultPage.results.length ? uiLabel('No completed analyses') : '') : uiLabel('Loading results…')))
        : (chats?.error ?? (!chats ? uiLabel('Loading saved chats…') : !savedChats.length ? uiLabel('No saved chats in this project') : ''));
    const rowCount = Math.max(1, panelRows - 3 - (section === 'files' ? 1 : 0) - (help ? 1 : 0) - (chosenResult ? 1 : 0));
    const start = Math.max(0, Math.min(position - Math.floor(rowCount / 2), items.length - rowCount));
    return h(Box, { key: section, paddingX: 1, flexDirection: 'column', flexBasis: 0, flexGrow: 1, minWidth: 0,
      borderStyle: 'round', borderColor: section === tab ? 'accent' : 'subtle' },
    h(Box, { onClick: () => setTab(section) }, line(uiLabel(TITLES[section]), { bold: true, color: section === tab ? 'accent' : undefined })),
    section === 'files' && line(directory === '.' ? './' : `./${directory}${sep}`, { dimColor: true }),
    items.slice(start, start + rowCount).map((item, offset) => {
      const selected = section === tab && position === start + offset;
      return h(Box, { key: item.id, onClick: () => pick(section, start + offset), backgroundColor: selected ? 'toolCardBackground' : undefined },
        line(`${selected ? '›' : ' '} ${item.title}`, { bold: selected || item.newChat, color: selected ? 'accent' : undefined }));
    }), help && line(help, { dimColor: true }),
    chosenResult && line(new Date(chosenResult.completedAt).toLocaleString(), { dimColor: true }));
  };
  return frame(header(columns < 64 ? uiLabel('Project overview') : BRAND,
    columns < 64 ? `[Ctrl+P] ${projectName}` : `${uiLabel('Project overview')}  /  ${projectName}  ▾  Ctrl+P`,
    () => { setProjectIndex(0); setChoosingProject(true); }),
    h(Box, { flexDirection: stacked ? 'column' : 'row', gap: stacked ? 0 : 1, marginTop: roomy ? 1 : 0 },
      ...MODES.map((mode, index) => {
        const { color, hint } = SHORTCUTS[mode];
        return h(Box, { key: mode, flexDirection: 'column', flexGrow: stacked ? 0 : 1, flexBasis: stacked ? undefined : 0,
          minWidth: 0, borderStyle: roomy ? 'round' : undefined, borderColor: color, paddingX: roomy ? 1 : 0,
          onClick: () => openConversation(undefined, mode) },
        h(Text, { bold: true, wrap: 'truncate-end' }, h(Text, { color }, `[${index + 1}]  `), WORKFLOWS[mode].title),
        roomy && line(hint, { dimColor: true }));
      })),
    !wide && h(Box, { gap: 2 }, ...TABS.map(item => h(Box, { key: item, onClick: () => setTab(item) },
      line(uiLabel(TITLES[item]), { bold: item === tab, underline: item === tab, color: item === tab ? 'accent' : undefined })))),
    h(Box, { flexGrow: 1, minHeight: 0, gap: 1, marginTop: 1 }, ...(wide ? TABS : [tab]).map(panel)),
    status, line(busy ? uiLabel('Opening…') : columns < 75 ? uiLabel('Tab Sections · ↑↓ · Enter · Esc Back')
      : uiLabel('Tab Sections · ↑↓ Browse · Enter Open · Ctrl+N New chat · Esc Back'), { dimColor: true }));
}
