// node --test scripts/ci/ で実行する。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildSummary,
  collect,
  matchPath,
  normalizeConfig,
  parseIssues,
  readConfig,
  riskySql,
} from './release-summary.mjs';

const SUPABASE = {
  issueKey: 'ABC',
  migrations: { dir: 'supabase/migrations', riskySql: true },
  authPaths: ['src/features/auth/', 'supabase/tests/', '**/*rls*'],
  configFiles: ['supabase/config.toml', 'app.json'],
  dependencyFiles: ['package.json', 'pnpm-lock.yaml'],
  checks: ['統合後の状態を、Preview で確かめた'],
  sections: [{ title: '確認用アカウント', body: '確認は、確認用のアカウントだけで行う。' }],
};

function summary({ subjects = [], changes = [], files = {}, diffs = {}, config = null }) {
  return buildSummary({
    subjects,
    changes: changes.map(([status, path]) => ({ status, path })),
    readHead: (path) => files[path] ?? '',
    diffOf: (path) => diffs[path] ?? '',
    config,
  });
}

test('設定ファイルなし: Issue の一覧、ワークフローと依存の変更だけが出る', () => {
  const md = summary({
    subjects: ['[abc-12] feat: ログイン画面を追加', 'ABC-13 投稿の修正 (#34)', 'utf-8 の扱いを直す'],
    changes: [
      ['M', '.github/workflows/ci.yml'],
      ['M', 'package.json'],
      ['A', 'supabase/migrations/001_drop.sql'],
      ['M', 'src/features/auth/login.ts'],
      ['M', 'app.json'],
    ],
    files: { 'supabase/migrations/001_drop.sql': 'drop table posts;' },
    diffs: { 'package.json': '+    "zod": "^4.0.0",\n-    "yup": "^1.0.0",' },
  });
  assert.match(md, /3 件のコミット、5 個のファイルの変更/);
  assert.match(md, /^- ABC-12 ログイン画面を追加$/m);
  assert.match(md, /^- ABC-13 投稿の修正 \(#34\)$/m);
  assert.doesNotMatch(md, /UTF-8/);
  assert.match(md, /CI・ワークフローの変更\*\*: `\.github\/workflows\/ci\.yml`/);
  assert.match(md, /依存・スクリプトの変更\*\*: `package\.json`/);
  assert.match(md, /\+ {4}"zod"/);
  assert.doesNotMatch(md, /マイグレーション|SQL|認証|設定ファイルの変更/);
});

test('設定ファイルなし: 注意の要る変更がなければ、その旨を出す', () => {
  const md = summary({ subjects: ['typo'], changes: [['M', 'README.md']] });
  assert.match(md, /- \(件名から Issue を読み取れたものはなし\)/);
  assert.match(md, /- \[ \] 特に注意が必要な領域の変更はない/);
});

test('Issue のキーを ABC にすると、[abc-12]・ABC-12 ... (#34) の件名から Issue を拾う', () => {
  const issues = parseIssues(
    [
      '[abc-12] feat: ログイン画面を追加',
      'ABC-12 ログイン画面 (#34)',
      'Merge pull request #35 from me/feature/abc-14',
      '[xyz-1] fix: 別のチーム',
    ],
    'ABC',
  );
  assert.deepEqual([...issues.keys()], ['ABC-12', 'ABC-14']);
  assert.deepEqual(issues.get('ABC-12'), { title: 'ログイン画面を追加', prs: ['34'] });

  const md = summary({ subjects: ['ABC-12 ログイン画面 (#34)'], config: { issueKey: 'ABC' } });
  assert.match(md, /^- ABC-12 ログイン画面 \(#34\)$/m);
});

test('マイグレーションのディレクトリを設定し、drop table を含む SQL を足すと、警告が出る', () => {
  const md = summary({
    changes: [
      ['A', 'supabase/migrations/002_drop.sql'],
      ['A', 'supabase/migrations/003_safe.sql'],
    ],
    files: {
      'supabase/migrations/002_drop.sql': 'drop table posts;',
      'supabase/migrations/003_safe.sql': '-- drop table posts;\ncreate table likes (id int);',
    },
    config: SUPABASE,
  });
  assert.match(md, /### ⚠️ 破壊的、またはデータに依存して失敗しうる SQL/);
  assert.match(md, /^- `supabase\/migrations\/002_drop\.sql`: 削除 \(drop\)$/m);
  assert.doesNotMatch(md, /003_safe\.sql`: /);
  assert.match(md, /\*\*マイグレーション \(2 件\)\*\*/);
});

test('riskySql を false にすると、SQL を読まない', () => {
  const md = summary({
    changes: [['A', 'db/migrate/002.sql']],
    files: { 'db/migrate/002.sql': 'drop table posts;' },
    config: { migrations: { dir: 'db/migrate/', riskySql: false } },
  });
  assert.doesNotMatch(md, /⚠️ 破壊的/);
  assert.match(md, /\*\*マイグレーション \(1 件\)\*\*: `db\/migrate\/002\.sql`/);
});

test('既存のマイグレーションの変更・削除は、警告の項目になる', () => {
  const md = summary({
    changes: [
      ['M', 'supabase/migrations/001_init.sql'],
      ['D', 'supabase/migrations/000_old.sql'],
    ],
    config: SUPABASE,
  });
  assert.match(
    md,
    /- \[ \] \*\*⚠️ 既存のマイグレーションが変更・削除されている\*\*: `supabase\/migrations\/001_init\.sql`、`supabase\/migrations\/000_old\.sql`/,
  );
  assert.doesNotMatch(md, /\*\*マイグレーション \(/);
});

test('設定: 認証・設定ファイル・依存のパスと、最後の確認の項目と文', () => {
  const md = summary({
    changes: [
      ['M', 'src/features/auth/login.ts'],
      ['A', 'supabase/policies/posts_rls.sql'],
      ['M', 'app.json'],
      ['M', 'pnpm-lock.yaml'],
      ['M', 'yarn.lock'],
    ],
    config: SUPABASE,
  });
  assert.match(md, /認証・RLS に関わる変更\*\*: `src\/features\/auth\/login\.ts`、`supabase\/policies\/posts_rls\.sql`/);
  assert.match(md, /設定ファイルの変更\*\*: `app\.json`/);
  assert.match(md, /依存・スクリプトの変更\*\*: `pnpm-lock\.yaml`。/);
  assert.doesNotMatch(md, /yarn\.lock/);
  assert.match(md, /- \[ \] 統合後の状態を、Preview で確かめた\n\n### 確認用アカウント\n\n確認は、確認用のアカウントだけで行う。\n$/);
});

test('matchPath: / で終わるパターン、*、**', () => {
  assert.ok(matchPath('src/auth/', 'src/auth/a/b.ts'));
  assert.ok(!matchPath('src/auth/', 'src/authx.ts'));
  assert.ok(matchPath('package.json', 'package.json'));
  assert.ok(!matchPath('package.json', 'apps/web/package.json'));
  assert.ok(matchPath('**/package.json', 'apps/web/package.json'));
  assert.ok(matchPath('**/package.json', 'package.json'));
  assert.ok(matchPath('apps/*/app.json', 'apps/web/app.json'));
  assert.ok(!matchPath('apps/*/app.json', 'apps/web/x/app.json'));
  assert.ok(matchPath('**/*rls*', 'supabase/tests/posts_rls_test.sql'));
  assert.ok(!matchPath('a.json', 'axjson'));
});

test('riskySql: コメントの行は見ない', () => {
  assert.deepEqual(riskySql('-- truncate posts;\nselect 1;'), []);
  assert.deepEqual(riskySql('alter table posts alter column id set not null;'), [
    'not null の追加 (既存の行が違反すると失敗する)',
  ]);
});

test('normalizeConfig: 知らないキーや、型の違いは失敗にする', () => {
  assert.throws(() => normalizeConfig({ issuekey: 'ABC' }), /知らないキー/);
  assert.throws(() => normalizeConfig({ authPaths: 'src/' }), /authPaths/);
  assert.throws(() => normalizeConfig({ migrations: {} }), /migrations\.dir/);
  assert.throws(() => normalizeConfig({ issueKey: 'A.C' }), /issueKey/);
  assert.throws(() => normalizeConfig({ sections: [{ title: 'x' }] }), /sections/);
  assert.equal(normalizeConfig({ issueKey: 'abc' }).issueKey, 'ABC');
});

test('collect: git の履歴から、件名・変更・中身を集める', () => {
  const dir = mkdtempSync(join(tmpdir(), 'release-summary-'));
  try {
    const git = (...args) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
        cwd: dir,
        encoding: 'utf8',
      }).trim();
    const write = (path, text) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    git('init', '-q', '-b', 'main');
    write('db/001.sql', 'create table a (id int);\n');
    write('package.json', '{\n  "dependencies": {}\n}\n');
    git('add', '.');
    git('commit', '-qm', 'init');
    const base = git('rev-parse', 'HEAD');
    write('db/001.sql', 'create table a (id bigint);\n');
    write('db/002.sql', 'drop table a;\n');
    write('package.json', '{\n  "dependencies": {\n    "zod": "^4.0.0"\n  }\n}\n');
    git('add', '.');
    git('commit', '-qm', '[abc-7] feat: テーブルを消す');
    const head = git('rev-parse', 'HEAD');

    const md = buildSummary({
      ...collect(base, head, { cwd: dir }),
      config: { issueKey: 'ABC', migrations: { dir: 'db' } },
    });
    assert.match(md, /1 件のコミット、3 個のファイルの変更/);
    assert.match(md, /^- ABC-7 テーブルを消す$/m);
    assert.match(md, /`db\/002\.sql`: 削除 \(drop\)/);
    assert.match(md, /既存のマイグレーションが変更・削除されている\*\*: `db\/001\.sql`/);
    assert.match(md, /\+ {4}"zod": "\^4\.0\.0"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: 設定ファイルがなくても動き、壊れた設定は失敗にする', () => {
  const script = fileURLToPath(new URL('./release-summary.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'release-summary-cli-'));
  try {
    const run = (...args) => execFileSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const commit = (msg) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', msg], {
        cwd: dir,
      });
    commit('init');
    commit('ABC-1 何か');
    assert.match(run('HEAD~1', 'HEAD', join(dir, 'missing.json')), /^- ABC-1 何か$/m);
    writeFileSync(join(dir, 'bad.json'), '{');
    assert.throws(() => run('HEAD~1', 'HEAD', join(dir, 'bad.json')), /設定ファイル/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('例の設定ファイル (templates/.github/release-summary.json) は、正しい形', () => {
  const file = fileURLToPath(new URL('../../templates/.github/release-summary.json', import.meta.url));
  const config = normalizeConfig(readConfig(file));
  assert.equal(config.issueKey, 'ABC');
  assert.equal(config.migrations.dir, 'supabase/migrations');
});
