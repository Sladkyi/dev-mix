import { uiLabel } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/i18n.js';
import { basename, resolve } from 'node:path';
import { Markdown } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/components/Markdown.js';
import { imagePathMediaType, readBoundedRegularFile } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/utils/pastedImagePath.js';
import { isPlainReturnInput } from '../../node_modules/@deepseek-harness-tui/dsh-tui/lib/types/utils/modifiers.js';
import { editDraft, EMPTY_DRAFT, readableText } from './editor.mjs';
import { createProject, sameProject } from './projects.mjs';
import { navigate, sceneRoute, scenes } from '../project/navigation.mjs';
import { BRAND, readWorkflow, selectStep, submitWorkflow, visibleAnswer, WORKFLOWS } from './workflows.mjs';
import { WorkflowPanel } from './workflow-panel.mjs';
import { useWindowLayer } from '../../window-transition.mjs';
import { SceneHeader } from '../scene-header.mjs';

const FOCUS = ['message', 'projects', 'conversations'];
const drafts = new Map();
const PAGE_STEP = 6;
const INITIAL_MESSAGES = 100;

function Editor({ React, ui, draft, columns, focused, placeholder, onClick }) {
  const { createElement: h } = React;
  const { Box, InputCaret, Text } = ui;
  const before = draft.text.slice(0, draft.caret).split('\n');
  const after = draft.text.slice(draft.caret).split('\n');
  const prefix = before.pop();
  const suffix = after.shift();
  const width = Math.max(12, columns - 5);
  const left = prefix.length > width ? `…${prefix.slice(-width)}` : prefix;
  const cursor = [...suffix][0] ?? ' ';
  const row = (value, key) => h(Text, { key, wrap: 'truncate-end' }, value || ' ');
  return h(Box, { flexDirection: 'column', borderStyle: 'round', borderColor: focused ? 'permission' : 'subtle', paddingX: 1, onClick },
    before.slice(-2).map((value, i) => row(value, `before-${i}`)),
    draft.text === ''
      ? h(Box, null, focused && h(InputCaret, null, ' '), h(Text, { dimColor: true, wrap: 'truncate-end' }, placeholder))
      : h(Text, { wrap: 'truncate-end' }, left,
        focused ? h(InputCaret, null, cursor) : cursor, suffix.slice(cursor.length)),
    after.slice(0, Math.max(0, 3 - before.length)).map((value, i) => row(value, `after-${i}`)));
}

function RailList({ React, ui, rows, position, limit, focused, onPick }) {
  const { createElement: h } = React;
  const { Box, Text } = ui;
  const start = Math.max(0, Math.min(position - Math.floor(limit / 2), rows.length - limit));
  return rows.slice(start, start + limit).map((row, offset) => {
    const index = start + offset;
    const highlighted = focused && position === index;
    return h(Box, { key: row.id, onClick: () => onPick(index), backgroundColor: highlighted ? 'toolCardBackground' : undefined },
      h(Text, { wrap: 'truncate-end', bold: highlighted || row.active, color: highlighted ? 'autoAccept' : undefined },
        `${highlighted ? '›' : row.active ? '•' : ' '} ${readableText(row.title)}`));
  });
}

export function AssistantScreen({ React, ui, channel, close }) {
  const { createElement: h, useEffect, useRef, useReducer, useState } = React;
  const { Box, Text, ScrollBox, useInput, useTerminalSize } = ui;
  const { columns, rows } = useTerminalSize();
  const wide = columns >= 92;
  const tooSmall = columns < 48 || rows < 15;
  const sessionId = channel.sessionId;
  const [route] = useState(() => sceneRoute(scenes.assistant));
  const [projectPath, selectProject] = useState(channel.cwd);
  const [focus, setFocus] = useState('message');
  const [projectIndex, setProjectIndex] = useState(0);
  const [chatIndex, setChatIndex] = useState(0);
  const [inventory, setInventory] = useState({ projects: [], chats: [], loading: true });
  const [revision, refresh] = useReducer(value => value + 1, 0);
  const [, renderDraft] = useReducer(value => value + 1, 0);
  const [limit, setLimit] = useState(INITIAL_MESSAGES);
  const [dialog, setDialog] = useState(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [storedWorkflow, setStoredWorkflow] = useState(null);
  const [attached, setAttached] = useState(null);
  const actionPending = useRef(false);
  const scroll = useRef(null);
  const draft = drafts.get(sessionId) ?? EMPTY_DRAFT;
  const active = sameProject(projectPath, channel.cwd);
  const workflow = storedWorkflow?.id === sessionId ? storedWorkflow.state : null;
  const screenshot = attached?.id === sessionId ? attached : null;

  useEffect(() => {
    try { setStoredWorkflow({ id: sessionId, state: readWorkflow(sessionId) }); }
    catch { setFailure('Не удалось прочитать состояние сценария.'); }
  }, [sessionId, channel.working]);

  useEffect(() => {
    if (channel.working) return;
    let activeRead = true;
    const enriched = new Map();
    const sessions = channel.listSessions(chat => {
      if (!activeRead) return;
      enriched.set(chat.id, chat);
      setInventory(previous => ({ ...previous, chats: previous.chats.map(row => row.id === chat.id ? chat : row) }));
    });
    Promise.allSettled([channel.listWorkspaceRegistry(), sessions]).then(([projects, chats]) => {
      if (!activeRead) return;
      setInventory(previous => ({
        projects: projects.status === 'fulfilled' ? projects.value : previous.projects,
        chats: chats.status === 'fulfilled' ? chats.value.map(chat => enriched.get(chat.id) ?? chat) : previous.chats,
        issue: projects.status === 'rejected' || chats.status === 'rejected',
        loading: false,
      }));
    });
    return () => { activeRead = false; };
  }, [sessionId, channel.working, revision]);

  useEffect(() => {
    selectProject(channel.cwd);
    setLimit(INITIAL_MESSAGES);
    scroll.current?.scrollToBottom();
  }, [channel.cwd, sessionId]);

  const projects = inventory.projects.slice();
  if (!projects.some(project => sameProject(project.path, channel.cwd))) {
    projects.unshift({ id: channel.cwd, path: channel.cwd, title: basename(channel.cwd) || uiLabel('Current project'), present: true });
  }
  const selectedProject = projects.find(project => sameProject(project.path, projectPath));
  const projectRows = [{ id: 'add-project', title: uiLabel('+ New project') }, ...projects.map(project => ({
    id: project.id, project, title: project.title, active: sameProject(project.path, projectPath),
  }))];
  const liveHasPrompt = channel.olderHistory || channel.rows.some(row => row.kind === 'user' && !row.label);
  const conversations = inventory.chats.filter(chat => sameProject(chat.cwd, projectPath)
    && chat.kind.kind !== 'subagent' && (chat.id === sessionId ? liveHasPrompt : chat.hasPrompt));
  const chatRows = [{ id: 'new-chat', title: uiLabel('+ New conversation') }, ...conversations.map(chat => ({
    id: chat.id, chat, title: chat.id === sessionId && channel.sessionTitle ? channel.sessionTitle : chat.title.text,
    active: chat.id === sessionId,
  }))];
  const projectPosition = Math.min(projectIndex, projectRows.length - 1);
  const chatPosition = Math.min(chatIndex, chatRows.length - 1);

  function updateDraft(value) {
    if (value.text) {
      if (!drafts.has(sessionId) && drafts.size >= 64) drafts.delete(drafts.keys().next().value);
      drafts.set(sessionId, value);
    } else drafts.delete(sessionId);
    renderDraft();
  }

  async function act(operation) {
    if (actionPending.current) return;
    if (channel.working || channel.ready === false) {
      setFailure(uiLabel('Wait for the current response to finish.'));
      return;
    }
    actionPending.current = true;
    setBusy(true);
    setFailure('');
    try { await operation(); }
    catch (error) { setFailure(error instanceof Error ? error.message : uiLabel('The operation failed.')); }
    finally {
      actionPending.current = false;
      setBusy(false);
      refresh();
    }
  }

  function openProjectForm() {
    if (actionPending.current) return;
    setFailure('');
    setDialog({ kind: 'new-project', fields: [EMPTY_DRAFT, EMPTY_DRAFT], focus: 0 });
  }

  function pickProject(index) {
    if (actionPending.current) return;
    setProjectIndex(index);
    const project = projectRows[index].project;
    if (!project) openProjectForm();
    else {
      selectProject(project.path);
      setChatIndex(0);
      setFocus('conversations');
      setFailure('');
    }
  }

  function newConversation() {
    void act(async () => {
      if (active) {
        if (!await channel.newSession()) throw new Error(uiLabel('Could not start a conversation.'));
      } else {
        const target = await channel.resolveWorkspace(projectPath);
        if (!target || !await channel.switchWorkspace(target)) throw new Error(uiLabel('Could not open this project folder.'));
      }
      setFocus('message');
    });
  }

  function pickConversation(index) {
    if (actionPending.current) return;
    setChatIndex(index);
    const chat = chatRows[index].chat;
    if (!chat) newConversation();
    else if (chat.id === sessionId) setFocus('message');
    else void act(async () => {
      const resume = await channel.resumeTo(chat.id);
      if (!resume.ok) throw new Error(uiLabel('Could not open this conversation.'));
      setFocus('message');
    });
  }

  function openRename() {
    const project = focus === 'projects' ? projectRows[projectPosition]?.project : undefined;
    const chat = focus === 'conversations' ? chatRows[chatPosition]?.chat : undefined;
    const target = project ?? chat ?? (active && focus === 'message' ? { id: sessionId, title: { text: channel.sessionTitle } } : undefined);
    if (!target) return;
    const text = project ? project.title : target.title.text ?? '';
    setFailure('');
    setDialog({ kind: project ? 'rename-project' : 'rename-chat', target, fields: [{ text, caret: text.length }], focus: 0 });
  }

  function saveDialog() {
    const title = dialog.fields[0].text.trim();
    if (!title) { setFailure(uiLabel('Enter a name to continue.')); return; }
    void act(async () => {
      if (dialog.kind === 'new-project') {
        const project = await createProject(channel, title, dialog.fields[1].text.trim());
        selectProject(project.path);
        setChatIndex(0);
        setFocus('message');
        if (!project.named) setFailure(uiLabel('Project opened. Its name could not be saved.'));
      } else if (dialog.kind === 'rename-project') {
        if (!await channel.renameWorkspaceAt(dialog.target.path, title)) throw new Error(uiLabel('Could not rename this project.'));
      } else if (!await channel.renameSessionTo(dialog.target.id, title)) {
        throw new Error(uiLabel('Could not rename this conversation.'));
      }
      setDialog(null);
    });
  }

  async function attachScreenshot(reference) {
    await act(async () => {
      const limits = channel.stagedImageLimits();
      if (!limits) throw new Error('В текущем профиле недоступны вложения.');
      const clean = reference.trim().replace(/^(["'])(.*)\1$/u, '$2');
      const drive = process.env.WSL_DISTRO_NAME && /^([a-z]):[\\/](.+)$/iu.exec(clean);
      const path = resolve(channel.cwd, drive ? `/mnt/${drive[1].toLowerCase()}/${drive[2].replace(/\\/gu, '/')}` : clean);
      const mediaType = imagePathMediaType(path);
      if (!mediaType) throw new Error('Укажите путь к PNG, JPEG, WebP или GIF.');
      const generation = channel.stagedImageGeneration();
      const data = await readBoundedRegularFile(path, limits.maxImageBytes);
      const { stageId } = await channel.stageComposerImage({ data, mediaType, path, name: basename(path) }, generation);
      if (sessionId !== channel.sessionId || generation !== channel.stagedImageGeneration()) {
        channel.discardStagedImage(stageId);
        throw new Error('Диалог сменился. Приложите скриншот снова.');
      }
      if (screenshot) channel.discardStagedImage(screenshot.stageId);
      setAttached({ id: sessionId, stageId, name: basename(path) });
      updateDraft(EMPTY_DRAFT);
    });
  }

  function chooseStep(index) {
    if (channel.working || actionPending.current || index < 0 || !workflow?.steps?.[index]) return;
    try { setStoredWorkflow({ id: sessionId, state: selectStep(sessionId, index) }); }
    catch { setFailure('Не удалось сохранить выбор шага.'); }
  }

  function send(draftBug = false) {
    const message = (drafts.get(sessionId) ?? EMPTY_DRAFT).text.trim();
    if (!active || (!message && !screenshot && !draftBug) || actionPending.current) return;
    if (channel.working || channel.ready === false || channel.pending?.length) {
      setFailure(uiLabel('Wait for the current response to finish.'));
      return;
    }
    if (workflow?.mode === 'test' && workflow.steps?.length && message.startsWith('/image ')) {
      void attachScreenshot(message.slice(7));
      return;
    }
    try {
      if (workflow) {
        const token = '[Image #1]';
        const images = screenshot ? [{ token, stageId: screenshot.stageId }] : undefined;
        const prompt = draftBug ? 'Составь задачу по подтверждённой ошибке.' : screenshot ? `${message || 'Результат на скриншоте.'}\n${token}` : message;
        submitWorkflow(channel, workflow, prompt, images, draftBug);
        if (screenshot) setAttached(null);
      } else channel.submit(message);
      if (!draftBug) updateDraft(EMPTY_DRAFT);
      setFailure('');
      scroll.current?.scrollToBottom();
    } catch { setFailure(uiLabel('Could not send this message.')); }
  }

  function loadOlder() {
    if (channel.olderHistory) channel.loadOlder();
    setLimit(previous => previous + INITIAL_MESSAGES);
  }

  function openProjectOverview() {
    if (!navigate(channel, scenes.project, { workspace: projectPath })) setFailure(uiLabel('Cannot open the project overview.'));
  }

  useInput((input, key, event) => {
    event.stopImmediatePropagation();
    if (actionPending.current) return;
    const escape = !key.isPasted && key.escape;
    const enter = !key.isPasted && (key.return || /^[\r\n]+$/u.test(input));
    const plainEnter = isPlainReturnInput(input, key);
    if (escape) {
      if (dialog) { setDialog(null); setFailure(''); }
      else if (!route?.project || !navigate(channel, scenes.project, { workspace: projectPath })) close();
      return;
    }
    if (tooSmall) return;
    if (dialog) {
      if (!key.isPasted && key.tab) {
        setDialog(current => {
          if (!current) return current;
          const length = current.fields.length + 1;
          return { ...current, focus: (current.focus + (key.shift ? length - 1 : 1)) % length };
        });
      } else if (plainEnter) {
        if (dialog.focus < dialog.fields.length) setDialog({ ...dialog, focus: dialog.focus + 1 });
        else saveDialog();
      } else if (dialog.focus < dialog.fields.length && (!key.ctrl && !key.meta || key.isPasted)) {
        setDialog(current => {
          if (!current) return current;
          const fields = current.fields.slice();
          if (!fields[current.focus]) return current;
          const edited = editDraft(fields[current.focus], readableText(input), key);
          if (edited.text.length > (current.focus === 0 ? 120 : 4096)) return current;
          fields[current.focus] = edited;
          return { ...current, fields };
        });
        setFailure('');
      }
      return;
    }
    const currentDraft = drafts.get(sessionId) ?? EMPTY_DRAFT;
    if (key.isPasted) {
      if (focus === 'message' && active) updateDraft(editDraft(currentDraft, input, key));
      return;
    }
    if (key.ctrl && !enter) {
      if (input === 'n') newConversation();
      else if (input === 'o') openProjectForm();
      else if (input === 'p') setFocus('projects');
      else if (input === 'g') openProjectOverview();
      else if (input === 'b' && workflow?.diagnosis?.status === 'confirmed') send(true);
      else if ((key.leftArrow || key.rightArrow) && workflow?.steps?.length) chooseStep(workflow.active + (key.leftArrow ? -1 : 1));
      else if (input === 'r') openRename();
      else if (input === 'u') loadOlder();
      else if (input === 'c' && channel.working) channel.cancel();
      return;
    }
    if (key.tab) {
      const next = FOCUS[(FOCUS.indexOf(focus) + (key.shift ? 2 : 1)) % FOCUS.length];
      setFocus(next);
      return;
    }
    if (focus !== 'message') {
      const isProject = focus === 'projects';
      const position = isProject ? projectPosition : chatPosition;
      const items = isProject ? projectRows : chatRows;
      if (plainEnter) (isProject ? pickProject : pickConversation)(position);
      else if (key.upArrow || key.downArrow || key.pageUp || key.pageDown) {
        const delta = key.upArrow ? -1 : key.downArrow ? 1 : key.pageUp ? -PAGE_STEP : PAGE_STEP;
        (isProject ? setProjectIndex : setChatIndex)(Math.max(0, Math.min(items.length - 1, position + delta)));
      }
    } else if (key.pageUp || key.pageDown || key.upArrow || key.downArrow) {
      const lines = key.pageUp || key.pageDown ? Math.max(1, (scroll.current?.getViewportHeight() ?? 2) - 1) : 1;
      scroll.current?.scrollBy((key.pageUp || key.upArrow ? -1 : 1) * lines);
    } else if (active && enter && (key.shift || key.meta)) updateDraft(editDraft(currentDraft, '\n', {}));
    else if (active && plainEnter) send();
    else if (active && !key.meta && !key.super) updateDraft(editDraft(currentDraft, input, key));
  }, { prepend: true });

  const line = (value, props) => h(Text, { wrap: 'truncate-end', ...props }, value);
  const action = (label, onClick) => h(Box, { onClick }, line(label, { bold: true, color: 'permission' }));
  const frame = (...children) => h(Box, { flexDirection: 'column', paddingX: 2, paddingY: 1, height: rows, width: '100%' }, ...children);
  const expandedHeader = wide && rows >= 27;
  const view = tooSmall ? ['compact'] : dialog ? [dialog.kind]
    : wide || focus === 'message' ? ['chat', sessionId, workflow?.active] : [focus];
  useWindowLayer('detail', ...view);
  const header = (title, subtitle) => h(SceneHeader, {
    React, ui, scene: 'assistant', title, subtitle, expanded: expandedHeader,
  });
  const status = failure ? line(readableText(failure), { color: 'error' }) : null;

  if (tooSmall) return frame(line(uiLabel('Assistant'), { bold: true }), line(uiLabel('Resize to 48 columns × 15 rows. Esc returns.')));
  if (dialog) {
    const title = dialog.kind === 'new-project' ? uiLabel('New project') : dialog.kind === 'rename-project' ? uiLabel('Rename project') : uiLabel('Rename conversation');
    return frame(header(title),
      ...dialog.fields.map((field, i) => h(Box, { key: i, flexDirection: 'column', marginTop: 1 },
        line(i === 0 ? uiLabel('Name') : uiLabel('Existing folder (optional) →')),
        h(Editor, { React, ui, draft: field, columns, focused: i === dialog.focus,
          placeholder: i === 0 ? uiLabel('Project or conversation name') : uiLabel('Leave empty to create a private project'),
          onClick: () => setDialog({ ...dialog, focus: i }) }))),
      action(busy ? uiLabel('Saving…') : `${dialog.focus === dialog.fields.length ? '› ' : ''}${uiLabel('Save')}`, saveDialog), status,
      line(uiLabel('Tab Fields · Enter Select / Save · Esc Cancel'), { dimColor: true }));
  }

  const showProjects = wide || focus === 'projects';
  const showChats = wide || focus === 'conversations';
  // Reserve the header, footer and list labels before splitting the visible rows.
  const listSpace = rows - (expandedHeader ? 4 : 2) - 4 - Number(!!failure)
    - (showProjects ? 2 : 0) - (showChats ? 1 : 0) - Number(wide) - Number(focus !== 'message')
    - Number(!!inventory.issue) - Number(showChats && !conversations.length);
  const projectLimit = wide ? Math.min(6, Math.max(1, Math.floor(listSpace / 2))) : Math.max(1, listSpace);
  const chatLimit = Math.max(1, listSpace - (showProjects ? Math.min(projectRows.length, projectLimit) : 0));
  const railWidth = wide ? Math.min(37, Math.floor(columns * 0.30)) : columns - 4;
  const chatWidth = wide ? columns - railWidth - 7 : columns - 4;
  const history = channel.rows.filter(row => (row.kind === 'assistant' || (row.kind === 'user' && !row.label)) && (row.text || row.images?.length));
  const notice = channel.notifications.filter(item => item.color === 'error' || item.color === 'warning').at(-1);
  const rail = (showProjects || showChats) && h(Box, { flexDirection: 'column', width: railWidth, flexShrink: 0, paddingRight: wide ? 1 : 0 },
    showProjects && action(uiLabel('Project overview (Ctrl+G)'), openProjectOverview),
    showProjects && h(Box, { flexDirection: 'column' },
      line(uiLabel('Projects'), { bold: true, color: focus === 'projects' ? 'permission' : undefined }),
      h(RailList, { React, ui, rows: projectRows, position: projectPosition, limit: projectLimit, focused: focus === 'projects', onPick: pickProject })),
    showChats && h(Box, { flexDirection: 'column', marginTop: wide ? 1 : 0 },
      line(uiLabel('Conversations'), { bold: true, color: focus === 'conversations' ? 'permission' : undefined }),
      h(RailList, { React, ui, rows: chatRows, position: chatPosition, limit: chatLimit, focused: focus === 'conversations', onPick: pickConversation }),
      !conversations.length && line(inventory.loading ? uiLabel('Loading conversations…') : uiLabel('No saved conversations'), { dimColor: true })),
    inventory.issue && line(uiLabel('Some saved items could not be loaded.'), { color: 'warning' }),
    (focus === 'projects' || focus === 'conversations') && line(uiLabel('↑↓ Browse · Enter Open · Ctrl+R Rename'), { dimColor: true }));
  const chat = (wide || focus === 'message') && h(Box, { flexDirection: 'column', flexGrow: 1, minWidth: 0, paddingLeft: wide ? 1 : 0,
    borderStyle: wide ? 'single' : undefined, borderLeft: wide, borderTop: false, borderBottom: false, borderRight: false, borderDimColor: true },
  line(readableText(`${selectedProject?.title || basename(projectPath)}  /  ${active ? channel.sessionTitle || uiLabel('New conversation') : uiLabel('Conversations')}`), { bold: true }),
  active ? h(React.Fragment, null,
    workflow && h(WorkflowPanel, { React, ui, state: workflow, onStep: chooseStep, onDraftBug: () => send(true), imageName: screenshot?.name }),
    h(ScrollBox, { ref: scroll, stickyScroll: true, flexGrow: 1, minHeight: 0, flexBasis: 0, flexDirection: 'column' },
      (channel.olderHistory || history.length > limit) && action(uiLabel('Load older messages (Ctrl+U)'), loadOlder),
      !history.length && line(uiLabel('Send a message to start the conversation.'), { dimColor: true }),
      ...history.slice(-limit).map(row => h(Box, { key: row.id, flexDirection: 'column', marginTop: 1, flexShrink: 0 },
        line(row.kind === 'user' ? uiLabel('You') : uiLabel('Assistant'), { bold: true, color: row.kind === 'user' ? 'userPromptLabel' : 'permission' }),
        row.kind === 'assistant'
          ? h(Markdown, { cacheTokens: !row.streaming, inlineMathImages: false }, readableText(workflow ? visibleAnswer(row.text) : row.text, true))
          : h(Text, null, readableText(row.text, true)),
        !!row.images?.length && line(uiLabel('Attachments: {{n}}').replace('{{n}}', row.images.length), { dimColor: true })))),
    line(channel.working ? uiLabel('Assistant is responding…  Ctrl+C Stop') : uiLabel('Enter Send · Shift+Enter New line · PgUp History'), { dimColor: true }),
    h(Editor, { React, ui, draft, columns: chatWidth, focused: focus === 'message',
      placeholder: workflow ? WORKFLOWS[workflow.mode].placeholder : uiLabel('Message the assistant…'), onClick: () => setFocus('message') }),
    notice && !failure && line(readableText(notice.text), { dimColor: !notice.color, color: notice.color }))
    : h(Box, { flexDirection: 'column', marginTop: 1 },
      line(uiLabel('Choose a conversation or start a new one.'), { dimColor: true }), action(uiLabel('+ New conversation'), newConversation)));

  return frame(header(workflow ? BRAND : uiLabel('Assistant'), readableText(channel.modelDisplay || channel.model || uiLabel('Choose a model'))),
    h(Box, { flexGrow: 1, minHeight: 0, marginTop: 1 }, rail, chat), status,
    line(busy ? uiLabel('Opening…') : uiLabel('Tab Focus · Ctrl+N New chat · Ctrl+O Project · Esc Back'), { dimColor: true }));
}
