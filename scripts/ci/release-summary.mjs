// リリースの PR (develop → main) に載せる、確認事項の要約を作る。
//
//   node release-summary.mjs <base> <head> [設定ファイル]   Markdown を標準出力に出す
//
// 人が見るべき点を、変更されたファイルの種類から機械的に選ぶ。文章の要約はしない
// (毎回同じ基準で、ローカルでテストでき、利用枠も使わないため)。
// リポジトリに固有の点 (Issue のキー、マイグレーション、認証のパスなど) は設定ファイルで渡す。
// 設定ファイルがなければ、汎用の部分 (Issue、ワークフロー、依存) だけを出す。形は docs/SETUP.md。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// ===== 設定 =====

export const DEFAULT_DEPENDENCY_FILES = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lock',
];

const CONFIG_KEYS = {
  issueKey: 'string',
  migrations: 'object',
  authPaths: 'array',
  configFiles: 'array',
  dependencyFiles: 'array',
  checks: 'array',
  sections: 'array',
};

// 設定のオブジェクトを確かめ、既定の値で埋める。null は設定ファイルなし。
export function normalizeConfig(raw) {
  const config = raw ?? {};
  if (typeof config !== 'object' || Array.isArray(config)) throw new Error('設定はオブジェクトにする');
  for (const [key, value] of Object.entries(config)) {
    const type = CONFIG_KEYS[key];
    if (!type) throw new Error(`設定に知らないキーがある: ${key}`);
    const actual = Array.isArray(value) ? 'array' : typeof value;
    if (actual !== type) throw new Error(`設定の ${key} は ${type} にする`);
  }
  const strings = (key) => {
    const list = config[key] ?? [];
    if (!list.every((s) => typeof s === 'string')) throw new Error(`設定の ${key} は文字列の配列にする`);
    return list;
  };
  if (config.issueKey !== undefined && !/^[A-Za-z][A-Za-z0-9]*$/.test(config.issueKey)) {
    throw new Error('設定の issueKey は英数字にする (例: ABC)');
  }
  let migrations = null;
  if (config.migrations) {
    const { dir, riskySql = true, ...rest } = config.migrations;
    if (Object.keys(rest).length) throw new Error(`設定の migrations に知らないキーがある: ${Object.keys(rest)}`);
    if (typeof dir !== 'string' || dir === '') throw new Error('設定の migrations.dir は文字列にする');
    if (typeof riskySql !== 'boolean') throw new Error('設定の migrations.riskySql は true か false にする');
    migrations = { dir: dir.replace(/\/+$/, ''), riskySql };
  }
  const sections = config.sections ?? [];
  for (const s of sections) {
    if (typeof s?.title !== 'string' || typeof s?.body !== 'string') {
      throw new Error('設定の sections は { "title": 文字列, "body": 文字列 } の配列にする');
    }
  }
  return {
    issueKey: config.issueKey?.toUpperCase() ?? null,
    migrations,
    authPaths: strings('authPaths'),
    configFiles: strings('configFiles'),
    dependencyFiles: config.dependencyFiles ? strings('dependencyFiles') : DEFAULT_DEPENDENCY_FILES,
    checks: strings('checks'),
    sections,
  };
}

// パスのパターン: `/` で終われば、その下のすべて。`*` は `/` 以外の 0 文字以上、`**` は `/` を含む 0 文字以上。
export function matchPath(pattern, path) {
  if (pattern.endsWith('/')) return path.startsWith(pattern);
  const source = pattern
    .split(/(\*\*\/?|\*)/)
    .map((part) => {
      if (part === '**/') return '(?:.*/)?';
      if (part === '**') return '.*';
      if (part === '*') return '[^/]*';
      return part.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
  return new RegExp(`^${source}$`).test(path);
}

// ===== 含まれる Issue =====

const TYPES = 'feat|fix|docs|style|refactor|perf|test|build|ci|chore';

// キーがあれば、件名のどこかの `ABC-12`・`abc-12` を拾う。
// なければ、先頭の `[abc-12]` か `ABC-12` だけを拾う (`utf-8` のような語を拾わないため)。
export function parseIssues(subjects, issueKey = null) {
  const issues = new Map();
  for (const subject of subjects) {
    let match;
    if (issueKey) {
      match = subject.match(new RegExp(`\\b(${issueKey}|${issueKey.toLowerCase()})-(\\d+)\\b`));
    } else {
      match = subject.match(/^\[([a-z][a-z0-9]*)-(\d+)\]/) ?? subject.match(/^([A-Z][A-Z0-9]*)-(\d+)\b/);
    }
    if (!match) continue;
    const id = `${match[1].toUpperCase()}-${match[2]}`;
    const pr = subject.match(/\(#(\d+)\)\s*$/)?.[1];
    const title = subject
      .replace(/^\[[^\]]+\]\s*/, '') // [abc-12] を除く
      .replace(/^[A-Za-z][A-Za-z0-9]*-\d+\s*/, '') // ABC-12 を除く
      .replace(new RegExp(`^(?:${TYPES})(?:\\([^)]*\\))?:\\s*`), '')
      .replace(/\s*\(#\d+\)\s*$/, '');
    if (!issues.has(id)) issues.set(id, { title, prs: [] });
    if (pr) issues.get(id).prs.push(pr);
  }
  return issues;
}

// ===== マイグレーション =====

// 破壊的、または、データに依存して失敗しうる SQL。
const RISKY = [
  [
    /\bdrop\s+(table|column|schema|policy|function|trigger|index|view|type|constraint)\b/i,
    '削除 (drop)',
  ],
  [/\btruncate\b/i, 'truncate'],
  [/\bdelete\s+from\b/i, 'delete'],
  [/\balter\s+table\b[^;]*\balter\s+column\b[^;]*\btype\b/i, '列の型の変更'],
  [/\brename\s+(to|column)\b/i, '名前の変更 (rename)'],
  [/\bset\s+not\s+null\b/i, 'not null の追加 (既存の行が違反すると失敗する)'],
  [/\badd\s+constraint\b/i, '制約の追加 (既存の行が違反すると失敗する)'],
  [/\bdisable\s+row\s+level\s+security\b/i, 'RLS の無効化'],
  [
    /\bgrant\s+(all|insert|update|delete|truncate)\b[^;]*\bto\b[^;]*\b(anon|public)\b/i,
    'anon / public への書き込み系の権限の付与',
  ],
];

// コメントの行を除いて見る。
export function riskySql(sql) {
  const code = sql
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return RISKY.filter(([pattern]) => pattern.test(code)).map(([, label]) => label);
}

// ===== 要約 =====

// subjects: base に無く head にある、コミットの件名。
// changes: 共通の祖先からの変更ファイル ({ status: 'A' | 'M' | 'D' | ..., path })。
// readHead(path): head での中身。diffOf(path): `git diff -U0` の出力。
export function buildSummary({ subjects, changes, readHead, diffOf, config: rawConfig = null }) {
  const config = normalizeConfig(rawConfig);
  const paths = (predicate) => changes.filter((c) => predicate(c.path));
  const matchesAny = (patterns) => (p) => patterns.some((pattern) => matchPath(pattern, p));

  const issues = parseIssues(subjects, config.issueKey);

  let addedMigrations = [];
  let touchedExisting = [];
  const warnings = [];
  if (config.migrations) {
    const { dir, riskySql: check } = config.migrations;
    const migrations = paths((p) => p.startsWith(`${dir}/`) && p.endsWith('.sql'));
    addedMigrations = migrations.filter((c) => c.status === 'A');
    touchedExisting = migrations.filter((c) => c.status !== 'A');
    if (check) {
      for (const { path } of addedMigrations) {
        for (const label of riskySql(readHead(path))) warnings.push(`\`${path}\`: ${label}`);
      }
    }
  }

  const workflows = paths((p) => p.startsWith('.github/'));
  const deps = paths(matchesAny(config.dependencyFiles));
  const configs = paths(matchesAny(config.configFiles));
  const authAndRls = paths(matchesAny(config.authPaths));

  const depLines = deps
    .filter((c) => c.status !== 'D' && /(^|\/)package\.json$/.test(c.path))
    .flatMap((c) => diffOf(c.path).split('\n'))
    .filter((l) => /^[+-]\s+"[^"]+":/.test(l))
    .slice(0, 30);

  const list = (items) => items.map((c) => `\`${c.path}\``).join('、');
  const lines = [];
  const out = (line = '') => lines.push(line);

  out('## リリースの確認事項');
  out();
  out(`${subjects.length} 件のコミット、${changes.length} 個のファイルの変更を、本番に反映する。`);
  out();

  out('### 含まれる Issue');
  out();
  if (issues.size === 0) {
    out('- (件名から Issue を読み取れたものはなし)');
  } else {
    for (const [id, { title, prs }] of issues) {
      const refs = prs.length ? ` (${prs.map((n) => `#${n}`).join(', ')})` : '';
      out(`- ${id} ${title}${refs}`);
    }
  }
  out();

  if (warnings.length > 0) {
    out('### ⚠️ 破壊的、またはデータに依存して失敗しうる SQL');
    out();
    for (const w of warnings) out(`- ${w}`);
    out();
    out('マージすると、本番の DB に適用される。内容を読んでから、バックアップを取ること。');
    out();
  }

  out('### 確認すること');
  out();
  const checks = [];
  if (addedMigrations.length > 0) {
    checks.push(
      `**マイグレーション (${addedMigrations.length} 件)**: ${list(addedMigrations)}。内容を読み、本番の DB のバックアップを取ってから、マージする。`,
    );
  }
  if (touchedExisting.length > 0) {
    checks.push(
      `**⚠️ 既存のマイグレーションが変更・削除されている**: ${list(touchedExisting)}。適用済みの履歴は変えてはいけない。意図したものか確かめる。`,
    );
  }
  if (authAndRls.length > 0) {
    checks.push(`**認証・RLS に関わる変更**: ${list(authAndRls)}。ログインとアクセス制御を試す。`);
  }
  if (deps.length > 0) {
    checks.push(
      `**依存・スクリプトの変更**: ${list(deps)}。` +
        (depLines.length
          ? `\n  \`\`\`diff\n${depLines.map((l) => `  ${l}`).join('\n')}\n  \`\`\``
          : ''),
    );
  }
  if (workflows.length > 0) {
    checks.push(`**CI・ワークフローの変更**: ${list(workflows)}。意図したものか確かめる。`);
  }
  if (configs.length > 0) {
    checks.push(`**設定ファイルの変更**: ${list(configs)}。本番の設定との差がないか確かめる。`);
  }
  if (checks.length === 0) {
    checks.push('特に注意が必要な領域の変更はない。画面の動作を確かめる。');
  }
  checks.push(...config.checks);
  for (const c of checks) out(`- [ ] ${c}`);

  for (const { title, body } of config.sections) {
    out();
    out(`### ${title}`);
    out();
    out(body.trim());
  }

  return `${lines.join('\n')}\n`;
}

// ===== git から集める =====

export function collect(base, head, { cwd } = {}) {
  const git = (...args) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const subjects = git('log', '--format=%s', `${base}..${head}`).split('\n').filter(Boolean);
  const changes = git('diff', '--name-status', '--no-renames', `${base}...${head}`)
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status, ...rest] = line.split('\t');
      return { status, path: rest.join('\t') };
    });
  return {
    subjects,
    changes,
    readHead: (path) => git('show', `${head}:${path}`),
    diffOf: (path) => git('diff', '--no-color', '-U0', `${base}...${head}`, '--', path),
  };
}

export function readConfig(file) {
  if (!file || !existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`設定ファイル ${file} を読めない: ${error.message}`);
  }
}

function main() {
  const [base, head, configFile] = process.argv.slice(2);
  if (!base || !head) {
    console.error('使い方: release-summary.mjs <base> <head> [設定ファイル]');
    process.exit(1);
  }
  try {
    const config = readConfig(configFile);
    process.stdout.write(buildSummary({ ...collect(base, head), config }));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
