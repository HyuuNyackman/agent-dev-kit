// node --test scripts/ci/ で実行する。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatGithubEnv, isMissingPreview, parseBuildEnv, previewUrl } from './cloudflare-workers.mjs';

const SCRIPT = fileURLToPath(new URL('./cloudflare-workers.mjs', import.meta.url));

test('build-env: 空と {} は変数なし', () => {
  assert.deepEqual(parseBuildEnv(''), []);
  assert.deepEqual(parseBuildEnv(undefined), []);
  assert.deepEqual(parseBuildEnv(' {} '), []);
});

test('build-env: 文字列・数・真偽を文字列にする', () => {
  assert.deepEqual(parseBuildEnv('{"PUBLIC_URL": "https://example.com", "PORT": 8080, "DEBUG": false, "EMPTY": ""}'), [
    ['PUBLIC_URL', 'https://example.com'],
    ['PORT', '8080'],
    ['DEBUG', 'false'],
    ['EMPTY', ''],
  ]);
});

test('build-env: JSON でない・オブジェクトでないものは失敗', () => {
  assert.throws(() => parseBuildEnv('PUBLIC_URL=x'), /JSON ではありません/);
  assert.throws(() => parseBuildEnv('["A"]'), /オブジェクト/);
  assert.throws(() => parseBuildEnv('null'), /オブジェクト/);
  assert.throws(() => parseBuildEnv('"A"'), /オブジェクト/);
});

test('build-env: 名前が不正なら失敗', () => {
  assert.throws(() => parseBuildEnv('{"1A": "x"}'), /名前が不正/);
  assert.throws(() => parseBuildEnv('{"A-B": "x"}'), /名前が不正/);
  assert.throws(() => parseBuildEnv('{"A B": "x"}'), /名前が不正/);
});

test('build-env: ワークフローとデプロイの名前は上書きできない', () => {
  for (const name of ['CLOUDFLARE_API_TOKEN', 'cloudflare_account_id', 'GITHUB_TOKEN', 'RUNNER_TEMP', 'ACTIONS_RUNTIME_TOKEN', 'PATH', 'NODE_OPTIONS']) {
    assert.throws(() => parseBuildEnv(JSON.stringify({ [name]: 'x' })), /上書きできない/, name);
  }
});

test('build-env: null・オブジェクト・配列の値は失敗 (未設定の変数は toJSON で "" になる)', () => {
  assert.throws(() => parseBuildEnv('{"A": null}'), /値は文字列/);
  assert.throws(() => parseBuildEnv('{"A": {"b": 1}}'), /値は文字列/);
  assert.throws(() => parseBuildEnv('{"A": [1]}'), /値は文字列/);
});

test('GITHUB_ENV の形: 改行を含む値も 1 つの変数になる', () => {
  assert.equal(
    formatGithubEnv([['A', 'x'], ['B', 'line1\nline2']], 'EOF_1'),
    'A<<EOF_1\nx\nEOF_1\nB<<EOF_1\nline1\nline2\nEOF_1\n',
  );
  assert.throws(() => formatGithubEnv([['A', 'a\nEOF_1\nB=x']], 'EOF_1'), /区切り/);
});

test('build-env のコマンド: GITHUB_ENV に書く', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-env-'));
  const envFile = join(dir, 'env');
  writeFileSync(envFile, '');
  execFileSync('node', [SCRIPT, 'build-env'], {
    env: { ...process.env, BUILD_ENV: '{"PUBLIC_URL": "https://example.com"}', GITHUB_ENV: envFile },
  });
  assert.match(readFileSync(envFile, 'utf8'), /^PUBLIC_URL<<(EOF_[0-9a-f]{32})\nhttps:\/\/example\.com\n\1\n$/);
});

test('build-env のコマンド: 不正な JSON なら失敗し、何も書かない', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cf-env-'));
  const envFile = join(dir, 'env');
  writeFileSync(envFile, '');
  const r = spawnSync('node', [SCRIPT, 'build-env'], { env: { ...process.env, BUILD_ENV: '{"CLOUDFLARE_API_TOKEN": "x"}', GITHUB_ENV: envFile } });
  assert.equal(r.status, 1);
  assert.match(String(r.stderr), /::error::/);
  assert.equal(readFileSync(envFile, 'utf8'), '');
});

const PREVIEW_OUTPUT = [
  ' ⛅️ wrangler 4.50.0',
  'Uploading assets... (3/3)',
  '{',
  '  "preview": {',
  '    "urls": ["https://pr-12-my-project.example.workers.dev"]',
  '  }',
  '}',
  '',
].join('\n');

test('preview-url: 進捗が混ざった出力から URL を取る', () => {
  assert.equal(previewUrl(PREVIEW_OUTPUT), 'https://pr-12-my-project.example.workers.dev');
  assert.equal(previewUrl(PREVIEW_OUTPUT.replaceAll('\n', '\r\n')), 'https://pr-12-my-project.example.workers.dev');
});

test('preview-url: JSON か URL がなければ失敗', () => {
  assert.throws(() => previewUrl('Uploading...\nerror'), /JSON がありません/);
  assert.throws(() => previewUrl('{\n  "preview": { "urls": [] }\n}\n'), /URL がありません/);
});

test('preview-url のコマンド: 標準入力から読む', () => {
  const out = execFileSync('node', [SCRIPT, 'preview-url'], { input: PREVIEW_OUTPUT });
  assert.equal(String(out).trim(), 'https://pr-12-my-project.example.workers.dev');
});

test('missing: code: 10025 だけを「Preview がない」とする', () => {
  assert.equal(isMissingPreview('✘ [ERROR] A request to the Cloudflare API failed. Preview not found [code: 10025]'), true);
  assert.equal(isMissingPreview('X [ERROR] ... (code: 10025)'), true);
  assert.equal(isMissingPreview('✘ [ERROR] Authentication error [code: 10000]'), false);
  assert.equal(isMissingPreview('code: 100250'), false);
  assert.equal(isMissingPreview(''), false);
});

test('missing のコマンド: 終了コードで返す', () => {
  assert.equal(spawnSync('node', [SCRIPT, 'missing'], { input: 'Preview not found [code: 10025]' }).status, 0);
  assert.equal(spawnSync('node', [SCRIPT, 'missing'], { input: 'network error' }).status, 1);
  assert.equal(spawnSync('node', [SCRIPT, 'unknown']).status, 2);
});
