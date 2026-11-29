#!/usr/bin/env node
// Linear の閉じた Issue のうち、決まりに合うものを消す (Linear に今の作業だけが見える状態を保つため)。
// 消す前に、Issue と Project を Obsidian の vault に Markdown で残す。AI を使わない。依存パッケージなし (Node 18 以上)。
//
//   node janitor.mjs check --config <path> [--json]          消す候補を出す。候補があれば 0、なければ 3 で終わる (Orca の precheck 用)
//   node janitor.mjs delete --config <path> --ids A-1,A-2    候補のうち、指定した Issue だけを消す一覧を出す (確認だけ)
//   node janitor.mjs delete --config <path> --ids ... --yes  vault にノートを書いてから消す (Linear の「最近削除した項目」に 30 日残る)
//   node janitor.mjs count --config <path> [--json]          Linear に置いている Issue の数と、maxIssues までの空きを出す
//
// vault が設定されていないか、ノートを書けなければ、何も消さない。
//
// 設定はワークスペースごとの値 (チームのキー、Project の名前、vault の場所) を含むので、git に入れない。
// ひな形は config.example.json。--config か環境変数 LINEAR_JANITOR_CONFIG で場所を渡す。
//
// 決まり (チームごとの値は設定ファイル):
//   - 開いている Issue は消さない
//   - keepLabel の付いた Issue、keepProjects の Project の Issue は消さない
//   - Completed・Canceled の Project の中の、閉じた Issue は消す
//   - Project に入っていない閉じた Issue は、閉じてから noProjectDays 日たったら消す
//   - deleteCanceled が false なら、Canceled の Issue は消さない
// API キー: 環境変数 LINEAR_API_KEY、なければ ~/.config/agent-dev-kit/linear-api-key

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENDPOINT = 'https://api.linear.app/graphql';
const DAY = 24 * 60 * 60 * 1000;
export const EXIT_NONE = 3;

export const DEFAULTS = { noProjectDays: 7, deleteCanceled: true, keepProjects: [], keepLabel: 'keep', archiveDir: null };

// 設定を読む。teams、vault (Obsidian の vault の場所)、maxIssues (Linear に置く Issue の上限) を返す。
export function loadSettings(path) {
  const teams = loadConfig(path);
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const vault = raw.vault ? resolve(dirname(path), raw.vault) : null;
  for (const [key, cfg] of Object.entries(teams)) if (!cfg.archiveDir) cfg.archiveDir = join('Linear', key);
  return { teams, vault, maxIssues: Number.isInteger(raw.maxIssues) ? raw.maxIssues : null };
}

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
    if (reason) out.push({ id: issue.id, identifier: issue.identifier, title: issue.title, reason, issue });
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
  if (!['check', 'delete', 'count'].includes(command)) {
    throw new Error('使い方: janitor.mjs check|count --config <path> [--json] | delete --config <path> --ids <A-1,A-2> [--yes]');
  }
  if (command === 'delete' && args.ids.length === 0) throw new Error('delete には --ids が要ります');
  return args;
}

export async function gql(apiKey, query, variables) {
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

const CLOSED_ISSUES = `query ClosedIssues($team: String!, $after: String) {
  issues(
    first: 100, after: $after,
    filter: { team: { key: { eq: $team } }, state: { type: { in: ["completed", "canceled"] } } }
  ) {
    nodes {
      id identifier title completedAt canceledAt
      state { type name }
      labels { nodes { name } }
      project { id name status { type } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

// ノートに書くための詳しい中身。消す Issue ごとに 1 回だけ読む。
const ISSUE_DETAIL = `query IssueDetail($id: String!) {
  issue(id: $id) {
    id identifier title url description createdAt completedAt canceledAt
    state { type name }
    assignee { name }
    labels { nodes { name } }
    project { id name }
    projectMilestone { name }
    parent { identifier }
    children(first: 100) { nodes { identifier } }
    relations(first: 50) { nodes { type relatedIssue { identifier } } }
    inverseRelations(first: 50) { nodes { type issue { identifier } } }
    attachments(first: 50) { nodes { title url } }
    comments(first: 100) { nodes { body createdAt user { name } externalUser { name } botActor { name } } }
  }
}`;

const PROJECT_DETAIL = `query ProjectDetail($id: String!) {
  project(id: $id) {
    name description content url startedAt completedAt canceledAt
    status { name }
    projectMilestones(first: 50) { nodes { name sortOrder } }
    issues(first: 250) { nodes { identifier title state { name } parent { identifier } projectMilestone { name } } }
  }
}`;

const COUNT_ISSUES = `query CountIssues($after: String) {
  issues(first: 250, after: $after) {
    nodes { state { type } }
    pageInfo { hasNextPage endCursor }
  }
}`;

const DELETE_ISSUE = `mutation($id: String!) { issueDelete(id: $id) { success } }`;

// ---- ノート (Obsidian の Markdown) ----

// ファイル名に使えない文字を除く (Windows と Obsidian のリンクで困る文字)。
export function safeName(s) {
  return String(s ?? '')
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '') || 'untitled';
}

const day = (iso) => (iso ? iso.slice(0, 10) : '');
const link = (target, alias) => (alias ? `[[${target}|${alias}]]` : `[[${target}]]`);
// YAML の値。JSON の文字列は YAML の二重引用符の文字列として読める。
const y = (v) => JSON.stringify(v ?? '');
const yList = (list) => `[${list.map(y).join(', ')}]`;

// vault の中のパス (vault からの相対)。Issue のノートの名前は ID だけにして、タイトルが変わってもリンクが切れないようにする。
export function projectDir(cfg, projectName) {
  return join(cfg.archiveDir, 'Projects', safeName(projectName));
}
export function projectNotePath(cfg, projectName) {
  return join(projectDir(cfg, projectName), `${safeName(projectName)}.md`);
}
export function issueNotePath(cfg, issue) {
  if (issue.project) return join(projectDir(cfg, issue.project.name), `${issue.identifier}.md`);
  const year = (issue.completedAt ?? issue.canceledAt ?? issue.createdAt ?? '').slice(0, 4) || 'unknown';
  return join(cfg.archiveDir, 'No Project', year, `${issue.identifier}.md`);
}
const noteLinkTarget = (path) => path.replace(/\\/g, '/').replace(/\.md$/, '');

// Obsidian の Bases の定義。Linear に近い見た目 (Project ごとの一覧、状態とマイルストーンのボード) で見る。
// 人が書き換えてよいので、なければ作るだけで、上書きしない。
export const BASE_FILE = 'Linear.base';
export function baseDefinition() {
  return `# linear-janitor が作った。書き換えてよい (janitor は上書きしない)。
filters:
  and:
    - file.inFolder(this.file.folder)
properties:
  id:
    displayName: ID
  title:
    displayName: タイトル
  project:
    displayName: Project
  milestone:
    displayName: マイルストーン
  state:
    displayName: 状態
  labels:
    displayName: ラベル
  closed:
    displayName: 閉じた日
views:
  - type: table
    name: Issue (Project ごと)
    filters:
      and:
        - 'type == "linear-issue"'
    groupBy:
      property: note.project
      direction: ASC
    order:
      - id
      - title
      - milestone
      - state
      - labels
      - closed
  - type: kanban
    name: 状態のボード
    filters:
      and:
        - 'type == "linear-issue"'
    groupBy:
      property: note.state
      direction: ASC
    groupOrder:
      - Backlog
      - Todo
      - In Progress
      - In Review
      - Done
      - Canceled
  - type: table
    name: Project
    filters:
      and:
        - 'type == "linear-project"'
    order:
      - title
      - status
      - started
      - closed
  - type: kanban
    name: この Project のボード
    filters:
      and:
        - 'type == "linear-issue"'
    groupBy:
      property: note.milestone
      direction: ASC
`;
}
const baseLinkTarget = (cfg) => noteLinkTarget(join(cfg.archiveDir, BASE_FILE));

export function issueNote(issue, { team, cfg, reason, archivedAt }) {
  const related = new Set();
  const blocks = [];
  const blockedBy = [];
  for (const r of issue.relations?.nodes ?? []) {
    const id = r.relatedIssue?.identifier;
    if (!id) continue;
    if (r.type === 'blocks') blocks.push(id);
    else related.add(id);
  }
  for (const r of issue.inverseRelations?.nodes ?? []) {
    const id = r.issue?.identifier;
    if (!id) continue;
    if (r.type === 'blocks') blockedBy.push(id);
    else related.add(id);
  }
  const links = (issue.attachments?.nodes ?? []).map((a) => a.url).filter(Boolean);
  const fm = [
    '---',
    'type: linear-issue',
    `id: ${y(issue.identifier)}`,
    `title: ${y(issue.title)}`,
    `aliases: ${yList([`${issue.identifier} ${issue.title}`])}`,
    `team: ${y(team)}`,
  ];
  if (issue.project) {
    fm.push(`project: ${y(link(noteLinkTarget(projectNotePath(cfg, issue.project.name)), issue.project.name))}`);
  }
  if (issue.projectMilestone) fm.push(`milestone: ${y(issue.projectMilestone.name)}`);
  if (issue.parent) fm.push(`parent: ${y(link(issue.parent.identifier))}`);
  const children = (issue.children?.nodes ?? []).map((c) => link(c.identifier));
  if (children.length) fm.push(`children: ${yList(children)}`);
  if (related.size) fm.push(`related: ${yList([...related].map((id) => link(id)))}`);
  if (blocks.length) fm.push(`blocks: ${yList(blocks.map((id) => link(id)))}`);
  if (blockedBy.length) fm.push(`blocked_by: ${yList(blockedBy.map((id) => link(id)))}`);
  fm.push(
    `state: ${y(issue.state?.name ?? issue.state?.type)}`,
    `labels: ${yList((issue.labels?.nodes ?? []).map((l) => l.name))}`,
  );
  if (issue.assignee?.name) fm.push(`assignee: ${y(issue.assignee.name)}`);
  fm.push(`created: ${day(issue.createdAt)}`, `closed: ${day(issue.completedAt ?? issue.canceledAt)}`);
  if (links.length) fm.push(`links: ${yList(links)}`);
  fm.push(`linear: ${y(issue.url)}`, `archived: ${day(archivedAt)}`, `archive_reason: ${y(reason)}`, 'tags: [linear]', '---');

  const body = ['', `# ${issue.identifier} ${issue.title}`, '', issue.description?.trim() || '(説明なし)', ''];
  const comments = [...(issue.comments?.nodes ?? [])]
    .filter((c) => !isSyncNotice(c))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (comments.length) {
    body.push('## コメント', '');
    for (const c of comments) {
      const who = c.user?.name ?? c.externalUser?.name ?? c.botActor?.name ?? '不明';
      body.push(`### ${who} · ${day(c.createdAt)}`, '', c.body.trim(), '');
    }
  }
  return fm.join('\n') + '\n' + body.join('\n');
}

// GitHub 連携が Issue ごとに付ける「このスレッドは GitHub と同期しています」の知らせ。中身がないので残さない。
const isSyncNotice = (c) => !c.user && /^This comment thread is synced to a corresponding/.test(c.body ?? '');

// Project のノート。Issue をマイルストーンごとに並べ、サブ Issue は字下げする。
export function projectNote(project, { team, archivedAt, cfg }) {
  const issues = project.issues?.nodes ?? [];
  const inProject = new Set(issues.map((i) => i.identifier));
  const childrenOf = new Map();
  for (const i of issues) {
    const p = i.parent?.identifier;
    if (p && inProject.has(p)) childrenOf.set(p, [...(childrenOf.get(p) ?? []), i]);
  }
  const byId = (a, b) => Number(a.identifier.split('-')[1]) - Number(b.identifier.split('-')[1]);
  const lines = (i, depth) => [
    `${'  '.repeat(depth)}- ${link(i.identifier)} ${i.title} (${i.state?.name ?? ''})`,
    ...(childrenOf.get(i.identifier) ?? []).sort(byId).flatMap((c) => lines(c, depth + 1)),
  ];
  const roots = issues.filter((i) => !(i.parent?.identifier && inProject.has(i.parent.identifier)));
  const milestones = [...(project.projectMilestones?.nodes ?? [])].sort((a, b) => a.sortOrder - b.sortOrder).map((m) => m.name);
  const groups = [...milestones, null];
  const list = [];
  for (const m of groups) {
    const items = roots.filter((i) => (i.projectMilestone?.name ?? null) === m).sort(byId);
    if (!items.length) continue;
    if (milestones.length) list.push(`### ${m ?? 'マイルストーンなし'}`, '');
    list.push(...items.flatMap((i) => lines(i, 0)), '');
  }

  return [
    '---',
    'type: linear-project',
    `title: ${y(project.name)}`,
    `team: ${y(team)}`,
    `status: ${y(project.status?.name)}`,
    `started: ${day(project.startedAt)}`,
    `closed: ${day(project.completedAt ?? project.canceledAt)}`,
    `linear: ${y(project.url)}`,
    `archived: ${day(archivedAt)}`,
    'tags: [linear]',
    '---',
    '',
    `# ${project.name}`,
    '',
    '## 説明',
    '',
    (project.content || project.description)?.trim() || '(説明なし)',
    '',
    '## Issue',
    '',
    ...(list.length ? list : ['(なし)', '']),
    ...(cfg ? ['## ボード', '', `![[${baseLinkTarget(cfg)}#この Project のボード]]`, ''] : []),
  ].join('\n');
}

// 消す Issue と、その Project のノートを vault に書く。1 つでも書けなければ例外になる (呼び出し側は何も消さない)。
export async function archiveToVault(apiKey, targets, { teams, vault, now = new Date(), log = () => {} }) {
  if (!vault) throw new Error('設定に vault (Obsidian の vault の場所) がありません。ノートを残せないので消しません');
  if (!existsSync(vault) || !statSync(vault).isDirectory()) throw new Error(`vault がありません: ${vault}。ノートを残せないので消しません`);
  const archivedAt = now.toISOString();
  const written = [];
  const projects = new Map();
  for (const t of targets) {
    const cfg = teams[t.team];
    const { issue } = await gql(apiKey, ISSUE_DETAIL, { id: t.id });
    const rel = issueNotePath(cfg, issue);
    write(join(vault, rel), issueNote(issue, { team: t.team, cfg, reason: t.reason, archivedAt }));
    written.push(rel);
    if (issue.project) projects.set(issue.project.id, { team: t.team, cfg });
  }
  for (const [id, { team, cfg }] of projects) {
    const { project } = await gql(apiKey, PROJECT_DETAIL, { id });
    const rel = projectNotePath(cfg, project.name);
    write(join(vault, rel), projectNote(project, { team, archivedAt, cfg }));
    written.push(rel);
  }
  for (const cfg of new Set(targets.map((t) => teams[t.team]))) {
    const rel = join(cfg.archiveDir, BASE_FILE);
    if (!existsSync(join(vault, rel))) {
      write(join(vault, rel), baseDefinition());
      written.push(rel);
    }
  }
  for (const rel of written) log(`  書いた: ${rel}`);
  return written;
}

function write(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

// ---- Linear ----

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

// ワークスペースの、アーカイブされていない Issue を数える (閉じていても、消すかアーカイブするまでは数に入る)。
export async function countIssues(apiKey) {
  let after = null;
  let total = 0;
  let open = 0;
  do {
    const data = await gql(apiKey, COUNT_ISSUES, { after });
    total += data.issues.nodes.length;
    open += data.issues.nodes.filter((i) => !['completed', 'canceled'].includes(i.state?.type)).length;
    after = data.issues.pageInfo.hasNextPage ? data.issues.pageInfo.endCursor : null;
  } while (after);
  return { total, open, closed: total - open };
}

export async function main(argv = process.argv.slice(2), { env = process.env, log = console.log, settings, now } = {}) {
  const args = parseArgs(argv);
  const { teams, vault, maxIssues } = settings ?? loadSettings(args.config ?? env.LINEAR_JANITOR_CONFIG);
  const apiKey = loadApiKey(env);

  if (args.command === 'count') {
    const c = await countIssues(apiKey);
    const room = maxIssues == null ? null : Math.max(0, maxIssues - c.total);
    if (args.json) log(JSON.stringify({ ...c, maxIssues, room }, null, 2));
    else {
      log(`Linear の Issue: ${c.total} 件 (開いている ${c.open}、閉じている ${c.closed})`);
      log(maxIssues == null ? '上限 (maxIssues) は設定されていません' : `上限 ${maxIssues} 件まで、あと ${room} 件作れる`);
    }
    return 0;
  }

  const candidates = await findCandidates(apiKey, teams);

  if (args.command === 'check') {
    const brief = candidates.map(({ issue, ...rest }) => rest);
    if (args.json) log(JSON.stringify({ count: candidates.length, candidates: brief }, null, 2));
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
  if (targets.length === 0) return 0;
  // 消す前に vault に書く。書けなければ、ここで例外になり、何も消さない。
  log(`vault に書く: ${vault}`);
  await archiveToVault(apiKey, targets, { teams, vault, now: now ?? new Date(), log });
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
