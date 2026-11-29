// node --test scripts/ci/ で実行する。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { END, START, updateSection } from './update-summary-section.mjs';

test('マーカーがない本文には、末尾に足す', () => {
  assert.equal(updateSection('人が書いた説明\n\n', '## 要約\n'), `人が書いた説明\n\n${START}\n## 要約\n${END}\n`);
});

test('本文が空なら、要約だけにする', () => {
  assert.equal(updateSection('', '## 要約'), `${START}\n## 要約\n${END}\n`);
});

test('マーカーがある本文では、その間だけを替え、人が書いた部分は変えない', () => {
  const body = `前の説明\r\n\r\n${START}\r\n古い要約\r\n${END}\r\n\r\n後ろの説明\r\n- [x] 人が付けた印\r\n`;
  assert.equal(
    updateSection(body, '新しい要約'),
    `前の説明\n\n${START}\n新しい要約\n${END}\n\n後ろの説明\n- [x] 人が付けた印\n`,
  );
});

test('同じ要約で 2 回替えても、本文は変わらない', () => {
  const once = updateSection('説明', '要約');
  assert.equal(updateSection(once, '要約'), once);
});

test('終わりのマーカーが始まりより前にしかなければ、末尾に足す', () => {
  const body = `${END}\n説明\n${START}`;
  assert.equal(updateSection(body, '要約'), `${body}\n\n${START}\n要約\n${END}\n`);
});
