#!/usr/bin/env node
// Manager を定期で起こすかを決める (Orca の automation の precheck 用)。AI を使わない。依存パッケージなし (Node 18 以上)。
//
//   node precheck.mjs --config <path> [--team ABC] [--json]
//
// 起こす理由があれば 0、なければ 3、エラー (設定・API キー・API) は 2 で終わる。起こす理由は次のどちらか:
//   - In Progress の Project に、起動してよい Issue がある
//     (状態が Backlog か Todo で、human:decision・human:task が付いていない)
//   - In Progress の Project の説明に「未作成:」の項目が残っていて、Issue を作る空きがある
//     (空きは linear-janitor の count と同じく maxIssues から数える。maxIssues がなければ、空きはあるものとする)
//
// 設定は linear-janitor と同じファイル (linear-janitor.json) を使う。teams のキーのチームの Issue・Project だけを見る。
// --team を付けると、そのチームだけを見る (Manager をリポジトリごとに動かすとき)。
// API キー: 環境変数 LINEAR_API_KEY、なければ ~/.config/agent-dev-kit/linear-api-key

import { countIssues, EXIT_NONE, gql, isMain, loadApiKey, loadSettings } from '../linear-janitor/janitor.mjs';

export { EXIT_NONE };
export const HUMAN_LABELS = ['human:decision', 'human:task'];
// Linear の状態の種類: Backlog は backlog、Todo は unstarted。
const READY_STATES = ['backlog', 'unstarted'];

export function parseArgs(argv) {
  const args = { json: false, config: null, teams: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--config') args.config = argv[++i];
    else if (a === '--team') args.teams.push(...(argv[++i] ?? '').split(',').map((s) => s.trim()).filter(Boolean));
    else throw new Error(`知らないオプションです: ${a}\n使い方: precheck.mjs --config <path> [--team ABC] [--json]`);
  }
  return args;
}

// 起動してよい Issue か。In Progress の Project にあることは、呼び出し側 (API の絞り込み) で確かめる。
export function isReady(issue) {
  if (!READY_STATES.includes(issue.state?.type)) return false;
  const labels = issue.labels?.nodes?.map((l) => l.name) ?? [];
  return !labels.some((l) => HUMAN_LABELS.includes(l));
}

// Project の説明の一覧に残っている「未作成:」の項目の数。
export function pendingItems(text) {
  return (text ?? '').split('\n').filter((line) => /^\s*(?:[-*+]|\d+\.)\s+未作成\s*[:：]/.test(line)).length;
}

const READY_ISSUES = `query PrecheckIssues($teams: [String!], $after: String) {
  issues(
    first: 100, after: $after,
    filter: {
      team: { key: { in: $teams } }
      project: { status: { type: { eq: "started" } } }
      state: { type: { in: ["backlog", "unstarted"] } }
    }
  ) {
    nodes {
      identifier title
      state { type name }
      labels { nodes { name } }
      project { name status { type } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const STARTED_PROJECTS = `query PrecheckProjects($after: String) {
  projects(first: 50, after: $after, filter: { status: { type: { eq: "started" } } }) {
    nodes {
      name content description
      status { type }
      teams(first: 20) { nodes { key } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

async function all(apiKey, query, variables, key) {
  const out = [];
  let after = null;
  do {
    const data = await gql(apiKey, query, { ...variables, after });
    out.push(...data[key].nodes);
    after = data[key].pageInfo.hasNextPage ? data[key].pageInfo.endCursor : null;
  } while (after);
  return out;
}

// 起こすかを決める。{ wake, ready, pending, room } を返す。
export async function precheck(apiKey, { teams, maxIssues }) {
  const issues = await all(apiKey, READY_ISSUES, { teams }, 'issues');
  // API の絞り込みに加えて、手元でも確かめる (Planned の Project の Issue や、着手済みの Issue を数えない)。
  const ready = issues.filter((i) => i.project?.status?.type === 'started' && isReady(i));

  const projects = await all(apiKey, STARTED_PROJECTS, {}, 'projects');
  const pending = projects
    .filter((p) => p.status?.type === 'started')
    .filter((p) => (p.teams?.nodes ?? []).some((t) => teams.includes(t.key)))
    .map((p) => ({ project: p.name, count: pendingItems(p.content || p.description) }))
    .filter((p) => p.count > 0);

  let room = null;
  if (pending.length && maxIssues != null) {
    const c = await countIssues(apiKey);
    room = Math.max(0, maxIssues - c.total);
  }
  const canCreate = pending.length > 0 && (maxIssues == null || room > 0);
  return { wake: ready.length > 0 || canCreate, ready, pending, room, maxIssues };
}

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, settings } = {}) {
  const args = parseArgs(argv);
  const s = settings ?? loadSettings(args.config ?? env.LINEAR_JANITOR_CONFIG);
  const known = Object.keys(s.teams);
  const unknown = args.teams.filter((t) => !known.includes(t));
  if (unknown.length) throw new Error(`設定にないチームです: ${unknown.join(', ')}`);
  const teams = args.teams.length ? args.teams : known;
  const apiKey = loadApiKey(env);

  const r = await precheck(apiKey, { teams, maxIssues: s.maxIssues });
  if (args.json) {
    const ready = r.ready.map((i) => ({ identifier: i.identifier, title: i.title, state: i.state?.name, project: i.project?.name }));
    log(JSON.stringify({ wake: r.wake, ready, pending: r.pending, maxIssues: r.maxIssues, room: r.room }, null, 2));
  } else {
    log(`起動してよい Issue: ${r.ready.length} 件`);
    for (const i of r.ready) log(`  ${i.identifier}  ${i.title}  (${i.state?.name}、${i.project?.name})`);
    if (r.pending.length) {
      log(`未作成: の項目が残る Project: ${r.pending.map((p) => `${p.project} (${p.count} 件)`).join(', ')}`);
      log(r.maxIssues == null ? '上限 (maxIssues) は設定されていません' : `Issue を作る空き: ${r.room} 件`);
    }
    log(r.wake ? 'Manager を起こす' : 'Manager を起こさない');
  }
  return r.wake ? 0 : EXIT_NONE;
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
