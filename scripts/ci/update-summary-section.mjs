// PR 本文の、マーカーで囲んだ部分だけを、要約に置き換える。マーカーがなければ、本文の末尾に足す。
// 本文のそれ以外の部分 (人が書いた説明) は変えない。
//
//   node update-summary-section.mjs <本文のファイル> <要約のファイル>   新しい本文を標準出力に出す
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const START = '<!-- release-summary:start -->';
export const END = '<!-- release-summary:end -->';

export function updateSection(rawBody, rawSummary) {
  const body = rawBody.replace(/\r\n/g, '\n');
  const section = `${START}\n${rawSummary.trim()}\n${END}`;
  const start = body.indexOf(START);
  const end = start === -1 ? -1 : body.indexOf(END, start);

  let next;
  if (start !== -1 && end !== -1) {
    next = body.slice(0, start) + section + body.slice(end + END.length);
  } else {
    next = body.trimEnd() === '' ? section : `${body.trimEnd()}\n\n${section}`;
  }
  return `${next.trimEnd()}\n`;
}

function main() {
  const [bodyFile, summaryFile] = process.argv.slice(2);
  if (!bodyFile || !summaryFile) {
    console.error('使い方: update-summary-section.mjs <本文のファイル> <要約のファイル>');
    process.exit(1);
  }
  process.stdout.write(updateSection(readFileSync(bodyFile, 'utf8'), readFileSync(summaryFile, 'utf8')));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
