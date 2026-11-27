#!/usr/bin/env node
// Cycle の Backlog の Issue を、まとめて Todo に動かす (計画の承認、ADR-0036 の形)。
// AI を使わない。依存パッケージなし (Node 18 以上の fetch)。
//
// 使い方:
//   LINEAR_API_KEY=... node .claude/skills/manager/scripts/approve-cycle.mjs --team XCL            # 次の Cycle の一覧を出すだけ
//   LINEAR_API_KEY=... node .claude/skills/manager/scripts/approve-cycle.mjs --team XCL --yes      # Todo に動かす
//   オプション: --cycle next|current|<番号> (既定 next)、--state <状態名> (既定 Todo)
//
// human:decision・human:task の付いた Issue は動かさない (エージェントが着手しないため)。

import { pathToFileURL } from 'node:url';

const ENDPOINT = 'https://api.linear.app/graphql';
export const SKIP_LABELS = ['human:decision', 'human:task'];

export function parseArgs(argv) {
  const args = { team: null, cycle: 'next', state: 'Todo', yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes' || a === '-y') args.yes = true;
    else if (a === '--team') args.team = argv[++i];
    else if (a === '--cycle') args.cycle = argv[++i];
    else if (a === '--state') args.state = argv[++i];
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`知らないオプションです: ${a}`);
  }
  if (!args.help && !args.team) throw new Error('--team <チームのキー> が要ります');
  if (!/^(next|current|\d+)$/.test(String(args.cycle))) {
    throw new Error(`--cycle は next・current・番号のどれかです: ${args.cycle}`);
  }
  return args;
}

// --cycle の値を、Linear の CycleFilter にする。
export function cycleFilter(team, cycle) {
  const base = { team: { key: { eq: team } } };
  if (cycle === 'next') return { ...base, isNext: { eq: true } };
  if (cycle === 'current') return { ...base, isActive: { eq: true } };
  return { ...base, number: { eq: Number(cycle) } };
}

// 動かす Issue と、ラベルのために動かさない Issue に分ける。
export function partitionIssues(issues, skipLabels = SKIP_LABELS) {
  const approve = [];
  const skipped = [];
  for (const issue of issues) {
    const labels = issue.labels?.nodes?.map((l) => l.name) ?? [];
    const hit = labels.filter((name) => skipLabels.includes(name));
    if (hit.length > 0) skipped.push({ ...issue, reason: hit.join(', ') });
    else approve.push(issue);
  }
  return { approve, skipped };
}

// 移す先の状態を選ぶ。名前が一致するものを優先し、なければ「未着手」の型の最初のもの。
export function pickTargetState(states, name) {
  const byName = states.find((s) => s.name === name);
  if (byName) return byName;
  const unstarted = states.find((s) => s.type === 'unstarted');
  if (unstarted) return unstarted;
  throw new Error(`状態「${name}」が見つかりません`);
}

// Linear の日時 (UTC) を、この PC のタイムゾーンの日付 (YYYY-MM-DD) にする。
export function localDate(iso, timeZone) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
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

const FIND_CYCLE = `query($filter: CycleFilter) {
  cycles(filter: $filter, first: 1) { nodes { id number name startsAt endsAt } }
}`;

const FIND_ISSUES = `query($team: String!, $cycle: ID!, $after: String) {
  teams(filter: { key: { eq: $team } }) { nodes { states { nodes { id name type } } } }
  issues(
    first: 100, after: $after,
    filter: { team: { key: { eq: $team } }, cycle: { id: { eq: $cycle } }, state: { type: { eq: "backlog" } } }
  ) {
    nodes { id identifier title labels { nodes { name } } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const UPDATE_ISSUE = `mutation($id: String!, $stateId: String!) {
  issueUpdate(id: $id, input: { stateId: $stateId }) { success }
}`;

export async function main(argv = process.argv.slice(2), env = process.env, log = console.log) {
  const args = parseArgs(argv);
  if (args.help) {
    log('使い方: node .claude/skills/manager/scripts/approve-cycle.mjs --team <KEY> [--cycle next|current|<番号>] [--state Todo] [--yes]');
    return 0;
  }
  const apiKey = env.LINEAR_API_KEY;
  if (!apiKey) throw new Error('環境変数 LINEAR_API_KEY がありません');

  const { cycles } = await gql(apiKey, FIND_CYCLE, { filter: cycleFilter(args.team, args.cycle) });
  const cycle = cycles.nodes[0];
  if (!cycle) {
    const hint =
      args.cycle === 'current'
        ? '今は進行中の Cycle がありません。まだ始まっていない Cycle は --cycle next か番号で指定してください。'
        : 'Linear のチームで Cycle が有効か、番号が正しいかを確かめてください。';
    throw new Error(`Cycle (${args.cycle}) が見つかりません。${hint}`);
  }

  const issues = [];
  let states = [];
  let after = null;
  do {
    const data = await gql(apiKey, FIND_ISSUES, { team: args.team, cycle: cycle.id, after });
    states = data.teams.nodes[0]?.states.nodes ?? states;
    issues.push(...data.issues.nodes);
    after = data.issues.pageInfo.hasNextPage ? data.issues.pageInfo.endCursor : null;
  } while (after);

  const target = pickTargetState(states, args.state);
  const { approve, skipped } = partitionIssues(issues);

  log(`Cycle ${cycle.number}${cycle.name ? ` (${cycle.name})` : ''}: ${localDate(cycle.startsAt)} 〜 ${localDate(cycle.endsAt)}`);
  log(`\n${target.name} に動かす (${approve.length} 件):`);
  for (const i of approve) log(`  ${i.identifier}  ${i.title}`);
  if (skipped.length > 0) {
    log(`\n動かさない (${skipped.length} 件、人の判断・作業が要る):`);
    for (const i of skipped) log(`  ${i.identifier}  ${i.title}  [${i.reason}]`);
  }

  if (approve.length === 0) {
    log('\n動かす Issue はありません。');
    return 0;
  }
  if (!args.yes) {
    log('\n確認だけしました。動かすには --yes を付けて実行してください。');
    return 0;
  }

  let failed = 0;
  for (const i of approve) {
    try {
      await gql(apiKey, UPDATE_ISSUE, { id: i.id, stateId: target.id });
      log(`  ✓ ${i.identifier}`);
    } catch (e) {
      failed++;
      log(`  ✗ ${i.identifier}: ${e.message}`);
    }
  }
  log(`\n${approve.length - failed} 件を ${target.name} にしました。${failed ? `${failed} 件は失敗しました。` : ''}`);
  return failed ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(
    (code) => process.exit(code),
    (e) => {
      console.error(`エラー: ${e.message}`);
      process.exit(1);
    },
  );
}
