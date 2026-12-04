import { constants, realpath as resolveLinks } from 'node:fs';
import { lstat, open, opendir, unlink } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const PREVIEW_BYTES = 64 * 1024;
const PREVIEW_ROWS = 5;
const EVENT_LOG_BYTES = 4 * 1024 * 1024;
const MAX_EVENTS = 50000;
const MAX_ENTRIES = 4000;
const TABLE_TYPES = new Set(['.csv', '.tsv']);
const realpath = promisify(resolveLinks);

export function displayText(text) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, ' ');
}

async function workspaceEntry(workspace, path) {
  const root = await realpath(workspace);
  const target = resolve(root, path);
  const subpath = relative(root, target);
  if (isAbsolute(subpath) || subpath === '..' || subpath.startsWith(`..${sep}`)) {
    throw new Error('Choose a path inside the workspace.');
  }
  if (relative(target, await realpath(target)) !== '') {
    throw new Error('Choose a file or directory directly inside the workspace.');
  }
  return target;
}

export async function listWorkspaceFiles(workspace, path, { tablesOnly = false } = {}) {
  const directory = await opendir(await workspaceEntry(workspace, path));
  const entries = [];
  let scanned = 0;
  for await (const entry of directory) {
    if (++scanned > MAX_ENTRIES) break;
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
    const folder = entry.isDirectory();
    const table = !folder && TABLE_TYPES.has(extname(entry.name).toLowerCase());
    if (folder || (entry.isFile() && (!tablesOnly || table))) {
      entries.push({ name: entry.name, path: join(path, entry.name), folder, table });
    }
  }
  entries.sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
  if (path !== '.') entries.unshift({ name: '..', path: dirname(path), folder: true });
  return { entries, limited: scanned > MAX_ENTRIES };
}

export function listTables(workspace, path) {
  return listWorkspaceFiles(workspace, path, { tablesOnly: true });
}

function detectDelimiter(text) {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;
  for (const char of text) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (char === '\n' || char === '\r') break;
      if (char === ',') commas++;
      if (char === ';') semicolons++;
    }
  }
  return semicolons > commas ? ';' : ',';
}

function parseRecords(text, delimiter, clipped, preview) {
  const records = [];
  let record = [];
  let cell = '';
  let inQuotes = false;
  let closedQuote = false;
  let started = false;
  const finishRecord = () => {
    if (started) records.push([...record, cell]);
    if (!preview && records.length > MAX_EVENTS + 1) throw new Error('Choose a log with at most 50,000 events.');
    record = [];
    cell = '';
    started = false;
    closedQuote = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else { inQuotes = false; closedQuote = true; }
    } else if (char === '\n' || char === '\r') {
      finishRecord();
      if (preview && records.length === PREVIEW_ROWS + 2) return records;
      if (char === '\r' && text[i + 1] === '\n') i++;
    } else {
      started = true;
      if (char === delimiter) {
        record.push(cell);
        if (!preview && record.length >= 256) throw new Error('Choose a log with at most 256 columns.');
        cell = '';
        closedQuote = false;
      } else if (!preview && (closedQuote || (char === '"' && cell !== ''))) {
        throw new Error(`Invalid quoting in record ${records.length + 1}.`);
      } else if (char === '"' && cell === '') inQuotes = true;
      else cell += char;
    }
  }
  if (inQuotes && !clipped) throw new Error(`Incomplete quoted field in record ${records.length + 1}.`);
  if (!clipped) finishRecord();
  return records;
}

async function readRecords(workspace, path, preview) {
  const limit = preview ? PREVIEW_BYTES : EVENT_LOG_BYTES;
  const target = await workspaceEntry(workspace, path);
  const extension = extname(target).toLowerCase();
  const before = await lstat(target, { bigint: true });
  if (!before.isFile() || !TABLE_TYPES.has(extension)) throw new Error('Choose a CSV or TSV file.');

  const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const current = await file.stat({ bigint: true });
    if (!current.isFile() || before.ino !== current.ino || before.dev !== current.dev) {
      throw new Error('The selected file changed. Select it again.');
    }
    if (!preview && current.size > BigInt(limit)) throw new Error('Choose a log of 4 MiB or less.');
    const buffer = Buffer.alloc(preview ? limit + 1 : Number(current.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    const clipped = length > limit;
    if (!preview && (length !== Number(current.size) || (await file.stat({ bigint: true })).mtimeNs !== current.mtimeNs)) {
      throw new Error('The selected file changed. Select it again.');
    }
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, Math.min(limit, length)), { stream: clipped });
    } catch {
      throw new Error('Choose a UTF-8 table.');
    }
    if (text.includes('\0')) throw new Error('Choose a UTF-8 table.');
    const [header = [], ...rows] = parseRecords(text, extension === '.tsv' ? '\t' : detectDelimiter(text), clipped, preview);
    return { header, rows, clipped };
  } finally {
    await file.close();
  }
}

export async function previewTable(workspace, path) {
  const { header, rows, clipped } = await readRecords(workspace, path, true);
  return { header, rows: rows.slice(0, PREVIEW_ROWS), clipped, more: rows.length > PREVIEW_ROWS };
}

export function readEventLog(workspace, path) {
  return readRecords(workspace, path, false);
}

// Exclusive creation also protects an existing diagram when two exports run together.
export async function writeWorkspaceCopy(workspace, directory, stem, extension, contents) {
  const parent = await workspaceEntry(workspace, directory);
  for (let number = 1; number <= 1000; number++) {
    const name = `${stem}${number === 1 ? '' : '-' + number}${extension}`;
    const path = join(parent, name);
    let handle;
    try { handle = await open(path, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') continue; throw error; }
    try {
      try { await handle.writeFile(contents); } finally { await handle.close(); }
    } catch (error) {
      await unlink(path);
      throw error;
    }
    return join(directory, name);
  }
  throw new Error('Too many copies with this name. Choose another filename.');
}
