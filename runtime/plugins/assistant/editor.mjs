import { stripVTControlCharacters } from 'node:util';

export const EMPTY_DRAFT = Object.freeze({ text: '', caret: 0 });
const MAX_DRAFT = 65536;

export function readableText(text, multiline = false) {
  return stripVTControlCharacters(text)
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\n/g, multiline ? '\n' : ' ');
}

function previousPoint(text, caret) {
  return caret - (caret > 1 && /[\ud800-\udbff][\udc00-\udfff]/.test(text.slice(caret - 2, caret)) ? 2 : 1);
}

export function editDraft({ text, caret }, input, key) {
  const before = () => Math.max(0, previousPoint(text, caret));
  const after = () => Math.min(text.length, caret + ((text.codePointAt(caret) ?? 0) > 0xffff ? 2 : 1));
  if (!key.isPasted) {
    if (key.leftArrow) return { text, caret: before() };
    if (key.rightArrow) return { text, caret: after() };
    if (key.home) return { text, caret: caret === 0 ? 0 : text.lastIndexOf('\n', caret - 1) + 1 };
    if (key.end) {
      const newline = text.indexOf('\n', caret);
      return { text, caret: newline < 0 ? text.length : newline };
    }
    if (key.backspace) return { text: text.slice(0, before()) + text.slice(caret), caret: before() };
    if (key.delete) return { text: text.slice(0, caret) + text.slice(after()), caret };
  }
  const addition = readableText(input, true);
  if (!addition || text.length + addition.length > MAX_DRAFT) return { text, caret };
  return { text: text.slice(0, caret) + addition + text.slice(caret), caret: caret + addition.length };
}
