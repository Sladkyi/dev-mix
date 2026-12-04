import assert from 'node:assert/strict';
import test from 'node:test';
import { editDraft, EMPTY_DRAFT, readableText } from '../runtime/plugins/assistant/editor.mjs';

test('preserves pasted multiline text and edits entire Unicode code points', () => {
  const message = 'Привет 😀\nВторая строка';
  const pasted = editDraft(EMPTY_DRAFT, message, { isPasted: true });
  assert.equal(pasted.text, message);
  const lineStart = editDraft(pasted, '', { home: true });
  assert.equal(lineStart.caret, 'Привет 😀\n'.length);
  const beforeLineBreak = editDraft(lineStart, '', { leftArrow: true });
  assert.deepEqual(editDraft(beforeLineBreak, '', { backspace: true }), {
    text: 'Привет \nВторая строка', caret: 'Привет '.length,
  });
  const beginning = editDraft({ text: '\nbody', caret: 0 }, '', { home: true });
  assert.equal(beginning.caret, 0);
  assert.equal(readableText('\x1b[31mred\x1b[0m\r\nnext\u202e', true), 'red\nnext ');
});
