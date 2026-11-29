// stack-cloudflare-workers.yml の判定。呼ばれたこのリポジトリの同じコミットから取って使う。
//
//   node cloudflare-workers.mjs build-env      環境変数 BUILD_ENV (JSON) を検査し、GITHUB_ENV のファイルに書く
//   node cloudflare-workers.mjs preview-url    標準入力の `wrangler preview --json` の出力から、Preview の URL を出す
//   node cloudflare-workers.mjs missing        標準入力の `wrangler preview delete` の出力が「Preview がない」(code: 10025) なら終了コード 0
import { randomBytes } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
// ワークフローとデプロイが使う名前は、ビルドの環境変数で上書きさせない。
const RESERVED = [/^GITHUB_/i, /^RUNNER_/i, /^ACTIONS_/i, /^CLOUDFLARE_/i, /^(PATH|HOME|NODE_OPTIONS|LD_PRELOAD|LD_LIBRARY_PATH)$/i];

/**
 * ビルドの環境変数の JSON を、[名前, 値] の配列にする。
 * 空の文字列は {} と同じ。オブジェクトでない、名前が不正・予約済み、値が文字列・数・真偽でないときは例外。
 */
export function parseBuildEnv(text) {
  const source = (text ?? '').trim();
  if (source === '') return [];
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new Error(`build-env が JSON ではありません: ${error.message}`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('build-env は、名前と値の JSON のオブジェクトにしてください (例: {"PUBLIC_API_URL": "https://..."})。');
  }
  return Object.entries(value).map(([name, v]) => {
    if (!NAME.test(name)) throw new Error(`build-env の名前が不正です: ${name}`);
    if (RESERVED.some((re) => re.test(name))) throw new Error(`build-env では上書きできない名前です: ${name}`);
    if (!['string', 'number', 'boolean'].includes(typeof v)) {
      throw new Error(`build-env の値は文字列・数・真偽にしてください: ${name}`);
    }
    return [name, String(v)];
  });
}

/** GITHUB_ENV に書く形にする。値に改行があっても壊れないよう、区切りの文字列を使う。 */
export function formatGithubEnv(entries, delimiter = `EOF_${randomBytes(16).toString('hex')}`) {
  return entries
    .map(([name, value]) => {
      if (value.includes(delimiter)) throw new Error(`build-env の値に区切りの文字列が含まれています: ${name}`);
      return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
    })
    .join('');
}

/**
 * `wrangler preview --json` の出力から URL を取る。
 * --json でも前にアップロードの進捗が混ざるので、`{` だけの行から `}` だけの行までを JSON として読む。
 */
export function previewUrl(output) {
  const lines = output.split(/\r?\n/);
  const start = lines.findIndex((line) => line === '{');
  const end = lines.findLastIndex((line) => line === '}');
  if (start < 0 || end < start) throw new Error('wrangler の出力に JSON がありません。');
  const json = JSON.parse(lines.slice(start, end + 1).join('\n'));
  const url = json?.preview?.urls?.[0];
  if (typeof url !== 'string' || url === '') throw new Error('wrangler の出力に Preview の URL がありません。');
  return url;
}

/** `wrangler preview delete` の失敗が「Preview がない」(code: 10025) か。 */
export function isMissingPreview(output) {
  return /code: 10025\b/.test(output);
}

async function main(command) {
  const stdin = () => readFileSync(0, 'utf8');
  switch (command) {
    case 'build-env': {
      const entries = parseBuildEnv(process.env.BUILD_ENV);
      if (entries.length > 0) appendFileSync(process.env.GITHUB_ENV, formatGithubEnv(entries));
      console.log(`ビルドの環境変数: ${entries.map(([name]) => name).join(', ') || '(なし)'}`);
      return 0;
    }
    case 'preview-url':
      console.log(previewUrl(stdin()));
      return 0;
    case 'missing':
      return isMissingPreview(stdin()) ? 0 : 1;
    default:
      console.error(`使い方: node cloudflare-workers.mjs build-env|preview-url|missing (受け取ったもの: ${command})`);
      return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv[2]).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`::error::${error.message}`);
      process.exit(1);
    },
  );
}
