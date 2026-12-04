import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const MAX_RESULT_LENGTH = 131072;
const PAGE_SIZE = 30;
const RESULT_NAME = /^\d{13}-[\da-f-]{36}\.json$/u;

function resultDirectory(workspace) {
  const home = process.env.DEVNEYA_HOME;
  if (!home || !isAbsolute(home) || !isAbsolute(workspace)) throw new Error('Analysis results require a local project.');
  const normalized = resolve(workspace);
  const identity = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  const key = createHash('sha256').update(identity).digest('hex');
  return join(home, 'data', 'analysis-results', key);
}

export function saveResult({ workspace, ...result }) {
  const directory = resultDirectory(workspace);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, `${String(result.completedAt).padStart(13, '0')}-${randomUUID()}.json`);
  const temporary = `${file}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ ...result, workspace }), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* The temporary write may not have started. */ }
    throw error;
  }
}

export async function listResults(workspace, page = 0) {
  const directory = resultDirectory(workspace);
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return { results: [], more: false }; throw error; }
  const names = entries.filter(entry => entry.isFile() && RESULT_NAME.test(entry.name)).map(entry => entry.name).sort().reverse();
  const start = page * PAGE_SIZE;
  const settled = await Promise.allSettled(names.slice(start, start + PAGE_SIZE).map(async id => {
    const result = JSON.parse(await readFile(join(directory, id), 'utf8'));
    if (typeof result.workspace !== 'string' || relative(workspace, result.workspace) !== ''
        || !['file', 'workflow', 'text', 'sessionId'].every(key => typeof result[key] === 'string')
        || !Number.isSafeInteger(result.completedAt)) throw new Error('Invalid result');
    return { ...result, id };
  }));
  return {
    results: settled.flatMap(item => item.status === 'fulfilled' ? [item.value] : []),
    more: names.length > start + PAGE_SIZE,
    incomplete: settled.some(item => item.status === 'rejected'),
  };
}

function textOf(message) {
  return message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
}

export function createAnalysisTracker(persist = saveResult) {
  const pending = new Map();
  return {
    begin({ rawInput, command, sessionId, workspace, file, workflow }) {
      if (!sessionId || !isAbsolute(workspace) || isAbsolute(file) || file === '..' || file.startsWith(`..${sep}`)) {
        throw new Error('Analysis results require a file in a local project.');
      }
      const request = { prompt: `/${command}${rawInput}`, sessionId, workspace, file, workflow };
      pending.set(sessionId, request);
      return () => { if (pending.get(sessionId) === request) pending.delete(sessionId); };
    },
    dispose(sessionId) { pending.delete(sessionId); },
    observe(sessionId, { type, data, time }) {
      const request = pending.get(sessionId);
      if (!request) return;
      if (type === 'turn/start') request.turn = data.turn;
      else if (type === 'user/message' && request.turn !== undefined && textOf(data) === request.prompt) request.admitted = request.turn;
      else if (type === 'assistant/message' && data.turn === request.admitted) {
        const answer = data.interrupted ? '' : textOf(data.message).trim();
        request.text = answer.slice(0, MAX_RESULT_LENGTH);
        request.truncated = answer.length > MAX_RESULT_LENGTH;
      } else if (type === 'turn/end' && data.turn === request.turn) {
        pending.delete(sessionId);
        if (data.reason.kind === 'completed' && request.admitted === data.turn && request.text) {
          const { workspace, file, workflow, text, truncated } = request;
          persist({ sessionId, workspace, file, workflow, text, truncated, completedAt: time });
        }
      }
    },
  };
}
