// skills/branch-protection/scripts/apply.sh のテスト。node --test scripts/ci/ で実行する。
// APM で skills/ の下を丸ごと配るので、テストは利用側に配らないよう、ここに置く。
// gh は、呼ばれた引数と標準入力を記録するだけの偽物に差し替える。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(
  new URL('../../skills/branch-protection/scripts/apply.sh', import.meta.url),
);
const TEMPLATE = fileURLToPath(
  new URL('../../templates/.github/branch-protection.json', import.meta.url),
);

function setup(config) {
  const dir = mkdtempSync(join(tmpdir(), 'branch-protection-'));
  const log = join(dir, 'gh.log');
  const gh = join(dir, 'gh');
  writeFileSync(
    gh,
    `#!/usr/bin/env bash
{ printf 'ARGS:%s\\n' "$*"; if [ "$1" = api ]; then printf 'BODY:'; tr -d '\\n'; echo; fi; } >> "${log}"
if [ "$1" = repo ]; then echo owner/from-gh; fi
`,
  );
  chmodSync(gh, 0o755);
  const configPath = join(dir, 'branch-protection.json');
  if (config !== undefined) {
    writeFileSync(configPath, typeof config === 'string' ? config : JSON.stringify(config));
  }
  return { dir, log, configPath };
}

function run(env, args) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${env.dir}:${process.env.PATH}` },
  });
  return { ...r, ghLog: existsSync(env.log) ? readFileSync(env.log, 'utf8') : '' };
}

const requests = (stdout) =>
  stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));

const CHECKS = ['check / check', 'ai-review / claude-review'];

test('--dry-run: 必須チェックの一覧が required_status_checks.contexts に入り、gh を呼ばない', () => {
  const env = setup({ required_checks: CHECKS });
  const r = run(env, ['--dry-run', '--repo', 'owner/repo', env.configPath]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.ghLog, '');

  const [develop, main, repo] = requests(r.stdout);
  assert.equal(develop.method, 'PUT');
  assert.equal(develop.path, 'repos/owner/repo/branches/develop/protection');
  assert.deepEqual(develop.body, {
    required_status_checks: { strict: false, contexts: CHECKS },
    enforce_admins: false,
    required_pull_request_reviews: { required_approving_review_count: 0 },
    restrictions: null,
    allow_force_pushes: false,
    allow_deletions: false,
  });
  assert.equal(main.method, 'PUT');
  assert.equal(main.path, 'repos/owner/repo/branches/main/protection');
  assert.deepEqual(main.body, { ...develop.body, enforce_admins: true });
  assert.deepEqual(repo, {
    method: 'PATCH',
    path: 'repos/owner/repo',
    body: { allow_auto_merge: true, delete_branch_on_merge: true },
  });
});

test('--dry-run: ブランチの名前を設定ファイルから読む', () => {
  const env = setup({ required_checks: CHECKS, develop_branch: 'dev', main_branch: 'release' });
  const r = run(env, ['--repo=owner/repo', '--dry-run', env.configPath]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    requests(r.stdout).map((q) => q.path),
    [
      'repos/owner/repo/branches/dev/protection',
      'repos/owner/repo/branches/release/protection',
      'repos/owner/repo',
    ],
  );
});

test('--dry-run: --repo がなければ gh repo view で決め、変える要求は送らない', () => {
  const env = setup({ required_checks: CHECKS });
  const r = run(env, ['--dry-run', env.configPath]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.ghLog, 'ARGS:repo view --json nameWithOwner --jq .nameWithOwner\n');
  assert.equal(requests(r.stdout)[0].path, 'repos/owner/from-gh/branches/develop/protection');
});

test('実行: dry-run と同じ JSON を gh api に渡す。2 回実行しても同じ要求になる', () => {
  const env = setup({ required_checks: CHECKS });
  const dry = requests(run(env, ['--dry-run', '--repo', 'owner/repo', env.configPath]).stdout);
  const first = run(env, ['--repo', 'owner/repo', env.configPath]);
  assert.equal(first.status, 0, first.stderr);
  const expected = dry
    .map((q) => `ARGS:api -X ${q.method} ${q.path} --input -\nBODY:${JSON.stringify(q.body)}\n`)
    .join('');
  // JSON の空白を除いて比べる
  const normalize = (s) =>
    s.replace(/^BODY:(.*)$/gm, (_, body) => `BODY:${JSON.stringify(JSON.parse(body))}`);
  assert.equal(normalize(first.ghLog), expected);

  const second = run(env, ['--repo', 'owner/repo', env.configPath]);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(normalize(second.ghLog), expected + expected);
});

test('--dry-run: delete_branch_on_merge を省くと true、false ならリポジトリの設定に false を送る', () => {
  for (const [value, expected] of [
    [undefined, true],
    [true, true],
    [false, false],
  ]) {
    const config = { required_checks: CHECKS };
    if (value !== undefined) config.delete_branch_on_merge = value;
    const env = setup(config);
    const r = run(env, ['--dry-run', '--repo', 'owner/repo', env.configPath]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(requests(r.stdout)[2].body, {
      allow_auto_merge: true,
      delete_branch_on_merge: expected,
    });
  }
});

test('テンプレートの設定ファイルは、そのまま通る', () => {
  const env = setup();
  const r = run(env, ['--dry-run', '--repo', 'owner/repo', TEMPLATE]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(requests(r.stdout).length, 3);
});

const bad = [
  ['設定ファイルがない', undefined, /設定ファイルがない/],
  ['JSON でない', '{ required_checks: [', /JSON として読めない/],
  ['オブジェクトでない', '["check / check"]', /オブジェクトでない/],
  ['required_checks がない', { develop_branch: 'develop' }, /required_checks は/],
  ['required_checks が空', { required_checks: [] }, /required_checks は/],
  ['required_checks が文字列', { required_checks: 'check / check' }, /required_checks は/],
  [
    'required_checks に文字列でない要素',
    { required_checks: ['check', 1] },
    /空でない文字列でない要素/,
  ],
  ['required_checks に空の文字列', { required_checks: [''] }, /空でない文字列でない要素/],
  ['required_checks に重複', { required_checks: ['a', 'a'] }, /同じ名前が 2 回/],
  ['知らないキー', { required_checks: CHECKS, required_check: [] }, /知らないキー: required_check/],
  ['ブランチの名前が空', { required_checks: CHECKS, main_branch: '' }, /main_branch は/],
  [
    'delete_branch_on_merge が文字列',
    { required_checks: CHECKS, delete_branch_on_merge: 'false' },
    /delete_branch_on_merge は/,
  ],
  ['ブランチが同じ', { required_checks: CHECKS, develop_branch: 'main' }, /同じ/],
];

for (const [name, config, message] of bad) {
  for (const dryRun of [true, false]) {
    test(`形が違う (${name}${dryRun ? '、--dry-run' : ''}): 何も変えずに、分かるエラーで止まる`, () => {
      const env = setup(config);
      const r = run(env, [...(dryRun ? ['--dry-run'] : []), env.configPath]);
      assert.equal(r.status, 1);
      assert.match(r.stderr, message);
      assert.equal(r.stdout, '');
      assert.equal(r.ghLog, '');
    });
  }
}

test('引数がない・知らないオプション: 使い方を出して止まる', () => {
  const env = setup({ required_checks: CHECKS });
  for (const args of [[], ['--force', env.configPath], [env.configPath, env.configPath]]) {
    const r = run(env, args);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /使い方/);
    assert.equal(r.ghLog, '');
  }
});
