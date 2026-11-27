#!/usr/bin/env node
// Linear の閉じた Issue のうち、決まりに合うものを消す (Linear に今の作業だけが見える状態を保つため)。
// AI を使わない。依存パッケージなし (Node 18 以上)。
//
//   node janitor.mjs check --config <path> [--json]          消す候補を出す。候補があれば 0、なければ 3 で終わる (Orca の precheck 用)
//   node janitor.mjs delete --config <path> --ids A-1,A-2    候補のうち、指定した Issue だけを消す一覧を出す (確認だけ)
//   node janitor.mjs delete --config <path> --ids ... --yes  消す (Linear の「最近削除した項目」に 30 日残る)
//
// 設定はワークスペースごとの値 (チームのキー、Project の名前) を含むので、git に入れない。
// ひな形は config.example.json。--config か環境変数 LINEAR_JANITOR_CONFIG で場所を渡す。
//
// 決まり (チームごとの値は設定ファイル):
//   - 開いている Issue は消さない
//   - keepLabel の付いた Issue、keepProjects の Project の Issue は消さない
//   - Completed・Canceled の Project の中の、閉じた Issue は消す
//   - Project に入っていない閉じた Issue は、閉じてから noProjectDays 日たったら消す
//   - deleteCanceled が false なら、Canceled の Issue は消さない
// API キー: 環境変数 LINEAR_API_KEY、なければ ~/.config/agent-dev-kit/linear-api-key

import { readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENDPOINT = 'https://api.linear.app/graphql';
const DAY = 24 * 60 * 60 * 1000;
export const EXIT_NONE = 3;

export const DEFAULTS = { noProjectDays: 7, deleteCanceled: true, keepProjects: [], keepLabel: 'keep' };

export function loadConfig(path) {
  if (!path) throw new Error('設定ファイルの場所がありません (--config か LINEAR_JANITOR_CONFIG)');
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`設定ファイルを読めません: ${path} (${e.message})`);
  }
  const teams = {};
  for (const [key, value] of Object.entries(raw.teams ?? {})) teams[key] = { ...DEFAULTS, ...value };
  if (Object.keys(teams).length === 0) throw new Error(`設定ファイルにチームがありません: ${path}`);
  return teams;
}

export function loadApiKey(env = process.env, read = readFileSync) {
  if (env.LINEAR_API_KEY) return env.LINEAR_API_KEY.trim();
  const file = env.LINEAR_API_KEY_FILE || join(homedir(), '.config', 'agent-dev-kit', 'linear-api-key');
  try {
    return read(file, 'utf8').trim();
  } catch {
    throw new Error(`Linear の API キーがありません (LINEAR_API_KEY か ${file})`);
  }
}

// 1 件の Issue が消す候補かを決める。候補なら理由の文字列、違えば null。
export function candidateReason(issue, cfg, now = Date.now()) {
  const stateType = issue.state?.type;
  if (stateType !== 'completed' && stateType !== 'canceled') return null;
  if (stateType === 'canceled' && !cfg.deleteCanceled) return null;
  const labels = issue.labels?.nodes?.map((l) => l.name) ?? [];
  if (labels.includes(cfg.keepLabel)) return null;

  const project = issue.project;
  if (project) {
    if (cfg.keepProjects.includes(project.name)) return null;
    const projectType = project.status?.type;
    if (projectType === 'completed' || projectType === 'canceled') return `Project「${project.name}」が閉じている`;
    return null;
  }
  const closedAt = Date.parse(issue.completedAt ?? issue.canceledAt ?? '');
  if (Number.isNaN(closedAt)) return null;
  const days = (now - closedAt) / DAY;
  if (days >= cfg.noProjectDays) return `Project なし、閉じてから ${Math.floor(days)} 日`;
  return null;
}

export function selectCandidates(issues, cfg, now = Date.now()) {
  const out = [];
  for (const issue of issues) {
    const reason = candidateReason(issue, cfg, now);
    if (reason) out.push({ id: issue.id, identifier: issue.identifier, title: issue.title, reason });
  }
  return out;
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  const args = { command, json: false, yes: false, ids: [], config: null };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--json') args.json = true;
    else if (a === '--yes') args.yes = true;
    else if (a === '--config') args.config = rest[++i];
    else if (a === '--ids') args.ids = (rest[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    else throw new Error(`知らないオプションです: ${a}`);
  }
  if (command !== 'check' && command !== 'delete') throw new Error('使い方: janitor.mjs check --config <path> [--json] | delete --config <path> --ids <A-1,A-2> [--yes]');
  if (command === 'delete' && args.ids.length === 0) throw new Error('delete には --ids が要ります');
  return args;
}

async function gql(apiKey, query, variables) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: apiKey },
    body: JSON.stringify({ query, variables }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors) {
    const message = body.errors?.map((e) => e.message).join('; ') || `HTTP ${res.status}`;
    throw new Error(`Linear の API がエラーを返しました: ${message}`);
  }
  return body.data;
}

const CLOSED_ISSUES = `query($team: String!, $after: String) {
  issues(
    first: 100, after: $after,
    filter: { team: { key: { eq: $team } }, state: { type: { in: ["completed", "canceled"] } } }
  ) {
    nodes {
      id identifier title completedAt canceledAt
      state { type }
      labels { nodes { name } }
      project { name status { type } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const DELETE_ISSUE = `mutation($id: String!) { issueDelete(id: $id) { success } }`;

export async function findCandidates(apiKey, teams, now = Date.now()) {
  const all = [];
  for (const [team, cfg] of Object.entries(teams)) {
    let after = null;
    const issues = [];
    do {
      const data = await gql(apiKey, CLOSED_ISSUES, { team, after });
      issues.push(...data.issues.nodes);
      after = data.issues.pageInfo.hasNextPage ? data.issues.pageInfo.endCursor : null;
    } while (after);
    all.push(...selectCandidates(issues, cfg, now).map((c) => ({ ...c, team })));
  }
  return all;
}

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, teams } = {}) {
  const args = parseArgs(argv);
  const config = teams ?? loadConfig(args.config ?? env.LINEAR_JANITOR_CONFIG);
  const apiKey = loadApiKey(env);
  const candidates = await findCandidates(apiKey, config);

  if (args.command === 'check') {
    if (args.json) log(JSON.stringify({ count: candidates.length, candidates }, null, 2));
    else {
      log(`消す候補: ${candidates.length} 件`);
      for (const c of candidates) log(`  ${c.identifier}  ${c.title}  (${c.reason})`);
    }
    return candidates.length > 0 ? 0 : EXIT_NONE;
  }

  // delete: 指定された Issue のうち、今も候補であるものだけを消す。
  const byKey = new Map(candidates.map((c) => [c.identifier, c]));
  const targets = args.ids.map((id) => byKey.get(id)).filter(Boolean);
  const skipped = args.ids.filter((id) => !byKey.has(id));
  if (skipped.length) log(`候補ではないので消さない: ${skipped.join(', ')}`);
  log(`消す: ${targets.length} 件`);
  for (const t of targets) log(`  ${t.identifier}  ${t.title}  (${t.reason})`);
  if (!args.yes) {
    log('確認だけしました。消すには --yes を付けて実行してください。');
    return 0;
  }
  let failed = 0;
  for (const t of targets) {
    try {
      await gql(apiKey, DELETE_ISSUE, { id: t.id });
      log(`  ✓ ${t.identifier}`);
    } catch (e) {
      failed++;
      log(`  ✗ ${t.identifier}: ${e.message}`);
    }
  }
  log(`${targets.length - failed} 件を消しました。${failed ? `${failed} 件は失敗しました。` : ''}`);
  return failed ? 1 : 0;
}

// 直接実行されたときだけ動かす。シンボリックリンク経由 (bot のフォルダの kit/) でも動くよう、実体のパスで比べる。
export function isMain(metaUrl, argv1) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}

if (isMain(import.meta.url, process.argv[1])) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`エラー: ${e.message}`);
      process.exit(2);
    },
  );
}
