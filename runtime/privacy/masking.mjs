import { randomBytes } from 'node:crypto';

export class PrivacyError extends Error {}

export const TYPES = Object.freeze([
  'PERSON', 'ORG', 'EMAIL', 'PHONE', 'ADDRESS', 'IDENTIFIER', 'AMOUNT', 'COMMERCIAL', 'SECRET',
]);

const REDACTED = '[REDACTED_SECRET]';
const COLUMNS = {
  PERSON: ['имя', 'фио', 'фамилия', 'name', 'full name'],
  ORG: ['компания', 'организация', 'поставщик', 'organization', 'company', 'supplier'],
  EMAIL: ['электронная почта', 'почта', 'email', 'e-mail'],
  PHONE: ['телефон', 'номер телефона', 'phone', 'phone number'],
  ADDRESS: ['адрес', 'address'],
  IDENTIFIER: ['счет', 'клиент', 'инн', 'снилс', 'договор', 'invoice', 'customer id', 'client id', 'contract id'],
  AMOUNT: ['сумма', 'цена', 'себестоимость', 'выручка', 'amount', 'price', 'revenue', 'unit cost'],
  SECRET: ['пароль', 'api key', 'ключ api', 'token', 'password'],
};
const columnTypes = new Map(Object.entries(COLUMNS).flatMap(([type, names]) => names.map(name => [name, type])));
const MONEY_NUMBER = String.raw`(?:\d{1,3}(?:[ .,\u00a0\u202f]\d{3})+|\d+)(?:[.,]\d{1,2})?`;
const MONEY = new RegExp(String.raw`(?<![\p{L}\d.,])(?:[$€₽][ \t]*${MONEY_NUMBER}(?!\d|[.,]\d)|${MONEY_NUMBER}[ \t\u00a0\u202f]*(?:[₽€]|руб(?:лей|ля|\.)?(?!\p{L})|(?:RUB|USD|EUR)(?!\p{L})))`, 'gidu');

const RULES = [
  ['SECRET', /-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|(?![\s\S]))/gd],
  ['SECRET', /\b(?:sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9_]{12,}|AKIA[A-Z0-9]{16})\b/gd],
  ['SECRET', /(?:\b(?:api[ _-]?key|password|access[ _-]?token)\b|пароль|ключ[ _-]?api)[ \t]*["']?[ \t]*[:=][ \t]*(["'])([^\r\n]*?)\1/gidu, 2],
  ['SECRET', /(?:\b(?:bearer|api[ _-]?key|password|access[ _-]?token)\b|пароль|ключ[ _-]?api)[ \t]*["']?[ \t]*(?:[:=][ \t]*|[ \t]+)["']?([^\s"'`,;|]{4,})/gidu, 1],
  ['EMAIL', /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gidu],
  ['PHONE', /(?<![\p{L}\d])(?:(?:\+7|7|8)[ \t-]*\(?\d{3}\)?[ \t-]*\d{3}[ \t-]*\d{2}[ \t-]*\d{2}|\+[1-689]\d(?:[ .()-]*\d){6,12})(?!\d)/gdu],
  ['IDENTIFIER', /(?:инн|снилс|огрн(?:ип)?|\binn\b)[ \t]*[:№#=]?[ \t]*(\d(?:[ -]?\d){8,14})(?!\d)/gidu, 1],
  ['AMOUNT', MONEY],
];

function exactMatches(text, value, type, ignoreCase = false) {
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const left = /^\d/.test(value) ? '(?<!\\d)' : '';
  const right = /\d$/.test(value) ? '(?!\\d)' : '';
  return Array.from(text.matchAll(new RegExp(left + escaped + right, ignoreCase ? 'giu' : 'gu')),
    match => ({ start: match.index, end: match.index + match[0].length, type }));
}

function cellsOnLine(line, offset) {
  return line.split(line.includes('\t') ? '\t' : '|').map(cell => {
    const text = cell.trim();
    const start = offset + cell.length - cell.trimStart().length;
    offset += cell.length + 1;
    return { text, start, end: start + text.length };
  });
}

function tableFields(text) {
  const fields = [];
  let columns = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const cells = cellsOnLine(line, offset);
    offset += line.length + 1;
    if (cells.length < 2) {
      columns = [];
      continue;
    }
    const types = cells.map(({ text }) => columnTypes.get(text.toLowerCase().replaceAll('ё', 'е').replace(/[*`]/g, '').split(',')[0].trim()));
    if (types.filter(Boolean).length >= 2) {
      columns = types;
      continue;
    }
    if (cells.length !== columns.length || cells.every(cell => !cell.text || /^:?-{2,}:?$/.test(cell.text))) continue;
    cells.forEach((cell, index) => {
      if (cell.text && columns[index]) fields.push({ ...cell, type: columns[index] });
    });
  }
  return fields;
}

export function knownSpans(text, sensitiveTerms) {
  const spans = [];
  for (const [type, pattern, group = 0] of RULES) {
    for (const match of text.matchAll(pattern)) {
      const [start, end] = match.indices[group];
      if (end > start) spans.push({ start, end, type });
    }
  }
  for (const { text: value, type, start, end } of tableFields(text)) {
    // Keep an identical reference when a table value occurs in a manager's note.
    spans.push({ type, start, end });
    if (value.length >= 3) spans.push(...exactMatches(text, value, type, true));
  }
  for (const term of sensitiveTerms) spans.push(...exactMatches(text, term, 'COMMERCIAL', true));
  return spans;
}

export function localOnly(text, terms) {
  const folded = text.normalize('NFKC').toLowerCase();
  return terms.some(term => folded.includes(term.normalize('NFKC').toLowerCase()));
}

function mergeSpans(spans) {
  const merged = [];
  for (const span of spans.toSorted((a, b) => a.start - b.start || b.end - a.end)) {
    const last = merged.at(-1);
    if (last && span.start < last.end) {
      last.end = Math.max(last.end, span.end);
      if (span.type === 'SECRET') last.type = 'SECRET';
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

function identity(type, value) {
  if (type === 'PHONE') {
    const digits = value.replace(/\D/g, '');
    return digits.length === 11 && digits.startsWith('8') ? '7' + digits.slice(1) : digits;
  }
  return type === 'PERSON' || type === 'ORG' ? value.toLowerCase() : value;
}

export function createMasking() {
  const scope = randomBytes(8).toString('hex');
  const aliases = new Map();
  const originals = new Map();
  const pattern = new RegExp(`\\[DV_${scope}_[A-Z]+_\\d+\\]`, 'g');

  function alias(type, original) {
    if (type === 'SECRET') return REDACTED;
    const key = `${type}\0${identity(type, original)}`;
    let placeholder = aliases.get(key);
    if (!placeholder) {
      placeholder = `[DV_${scope}_${type}_${aliases.size + 1}]`;
      aliases.set(key, placeholder);
      originals.set(placeholder, restoreText(original));
    }
    return placeholder;
  }

  function mask(text, spans) {
    let offset = 0;
    const parts = [];
    for (const { start, end, type } of mergeSpans(spans)) {
      parts.push(text.slice(offset, start), alias(type, text.slice(start, end)));
      offset = end;
    }
    parts.push(text.slice(offset));
    return parts.join('');
  }

  function detectorView(text) {
    // Keep offsets while hiding temporary aliases from the classifier.
    return text.replace(pattern, marker => ' '.repeat(marker.length))
      .replaceAll(REDACTED, ' '.repeat(REDACTED.length));
  }

  function applyDetector(text, view, fragments) {
    if (fragments.length > 128) throw new PrivacyError('Too many sensitive fragments for one request.');
    const spans = [];
    for (const { type, value } of fragments) {
      const matches = exactMatches(view, value, type);
      if (!matches.length) throw new PrivacyError('The local detector returned a fragment absent from the source.');
      for (const match of matches) {
        // A detector may identify a whole confidential phrase around an existing alias.
        // Expand the range so it never rewrites part of the alias.
        for (const marker of text.matchAll(pattern)) {
          const end = marker.index + marker[0].length;
          if (match.start < end && marker.index < match.end) {
            match.start = Math.min(match.start, marker.index);
            match.end = Math.max(match.end, end);
          }
        }
        spans.push(match);
      }
    }
    return mask(text, spans);
  }

  function restoreText(text) {
    return text.replace(pattern, marker => originals.get(marker) ?? marker);
  }

  function restoreJson(value) {
    if (typeof value === 'string') return restoreText(value);
    if (Array.isArray(value)) return value.map(restoreJson);
    if (!value || typeof value !== 'object') return value;
    const entries = new Map();
    for (const [key, nested] of Object.entries(value)) {
      const restored = restoreText(key);
      if (entries.has(restored)) throw new PrivacyError('The provider returned ambiguous JSON keys.');
      entries.set(restored, restoreJson(nested));
    }
    return Object.fromEntries(entries);
  }

  function restore(text) {
    const fenced = /^(```(?:json)?[ \t]*\r?\n)([\s\S]*?)(\r?\n```[ \t]*)$/i.exec(text);
    let json;
    try { json = JSON.parse(fenced?.[2] ?? text); } catch { return restoreText(text); }
    const restored = JSON.stringify(restoreJson(json), null, 2);
    return fenced ? fenced[1] + restored + fenced[3] : restored;
  }

  return { mask, detectorView, applyDetector, restore };
}
