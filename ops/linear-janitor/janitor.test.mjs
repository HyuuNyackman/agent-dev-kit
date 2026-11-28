import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  candidateReason, DEFAULTS, EXIT_NONE, issueNote, issueNotePath, loadApiKey, loadConfig, loadSettings, main, parseArgs,
  projectNote, safeName, selectCandidates,
} from './janitor.mjs';

test('loadConfig: 既定の値を足す。場所がない・チームがない・読めないときはエラー', () => {
  const dir = mkdtempSync(join(tmpdir(), 'janitor-'));
  const ok = join(dir, 'ok.json');
  writeFileSync(ok, JSON.stringify({ teams: { XCL: { noProjectDays: 3 } } }));
  assert.deepEqual(loadConfig(ok).XCL, { ...DEFAULTS, noProjectDays: 3 });
  const empty = join(dir, 'empty.json');
  writeFileSync(empty, '{"teams":{}}');
  assert.throws(() => loadConfig(empty), /チームがありません/);
  assert.throws(() => loadConfig(undefined), /--config/);
  assert.throws(() => loadConfig(join(dir, 'none.json')), /読めません/);
});

test('example の設定は読める', () => {
  const teams = loadConfig(new URL('./config.example.json', import.meta.url).pathname);
  assert.ok(Object.keys(teams).length > 0);
});

const NOW = Date.parse('2026-12-01T00:00:00Z');
const cfg = { ...DEFAULTS };
const issue = (over) => ({
  id: 'u1',
  identifier: 'XCL-1',
  title: 'A',
  state: { type: 'completed' },
  completedAt: '2026-11-20T00:00:00Z',
  canceledAt: null,
  labels: { nodes: [] },
  project: null,
  ...over,
});

test('開いている Issue は消さない', () => {
  assert.equal(candidateReason(issue({ state: { type: 'started' } }), cfg, NOW), null);
  assert.equal(candidateReason(issue({ state: { type: 'backlog' } }), cfg, NOW), null);
  assert.equal(candidateReason(issue({ state: { type: 'unstarted' } }), cfg, NOW), null);
});

test('閉じた Project の中の、閉じた Issue は消す', () => {
  const r = candidateReason(issue({ project: { name: 'P', status: { type: 'completed' } } }), cfg, NOW);
  assert.match(r, /P/);
  assert.ok(candidateReason(issue({ project: { name: 'P', status: { type: 'canceled' } } }), cfg, NOW));
});

test('開いている Project の中の、閉じた Issue は消さない', () => {
  for (const type of ['backlog', 'planned', 'started', 'paused']) {
    assert.equal(candidateReason(issue({ project: { name: 'P', status: { type } } }), cfg, NOW), null);
  }
});

test('Project なしは、閉じてから noProjectDays 日たったら消す', () => {
  assert.ok(candidateReason(issue({ completedAt: '2026-11-24T00:00:00Z' }), cfg, NOW)); // 7 日
  assert.equal(candidateReason(issue({ completedAt: '2026-11-25T00:00:00Z' }), cfg, NOW), null); // 6 日
  assert.equal(candidateReason(issue({ completedAt: null }), cfg, NOW), null);
});

test('keep のラベルと、守る Project は消さない', () => {
  assert.equal(candidateReason(issue({ labels: { nodes: [{ name: 'keep' }] } }), cfg, NOW), null);
  const keepCfg = { ...cfg, keepProjects: ['記録'] };
  assert.equal(candidateReason(issue({ project: { name: '記録', status: { type: 'completed' } } }), keepCfg, NOW), null);
});

test('deleteCanceled が false なら、Canceled は消さない', () => {
  const canceled = issue({ state: { type: 'canceled' }, completedAt: null, canceledAt: '2026-11-01T00:00:00Z' });
  assert.ok(candidateReason(canceled, cfg, NOW));
  assert.equal(candidateReason(canceled, { ...cfg, deleteCanceled: false }, NOW), null);
});

test('selectCandidates: 候補だけを理由つきで返す', () => {
  const out = selectCandidates(
    [issue({ identifier: 'XCL-1' }), issue({ identifier: 'XCL-2', state: { type: 'started' } })],
    cfg,
    NOW,
  );
  assert.deepEqual(out.map((c) => c.identifier), ['XCL-1']);
  assert.ok(out[0].reason);
});

test('parseArgs', () => {
  assert.equal(parseArgs(['check']).command, 'check');
  assert.equal(parseArgs(['count', '--json']).command, 'count');
  assert.equal(parseArgs(['check', '--config', '/a.json']).config, '/a.json');
  assert.deepEqual(parseArgs(['delete', '--ids', 'XCL-1, XCL-2']).ids, ['XCL-1', 'XCL-2']);
  assert.throws(() => parseArgs(['delete']), /--ids/);
  assert.throws(() => parseArgs(['purge']), /使い方/);
});

test('loadApiKey: 環境変数を優先し、なければファイル', () => {
  assert.equal(loadApiKey({ LINEAR_API_KEY: ' k1 ' }), 'k1');
  assert.equal(loadApiKey({ LINEAR_API_KEY_FILE: '/x' }, () => 'k2\n'), 'k2');
  assert.throws(() => loadApiKey({ LINEAR_API_KEY_FILE: '/x' }, () => { throw new Error('no'); }), /API キー/);
});

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return { ok: true, status: 200, json: async () => handler(body) };
  };
  return calls;
}

// Linear の API のまね。一覧・Issue の詳細・Project の詳細・削除・数えるに答える。
function linearMock({ list = [issue({ id: 'u1', identifier: 'XCL-1' })], detail = {}, project = null, countNodes = [] } = {}) {
  return (b) => {
    if (b.query.includes('issueDelete')) return { data: { issueDelete: { success: true } } };
    if (b.query.includes('IssueDetail')) return { data: { issue: { ...list.find((i) => i.id === b.variables.id), ...detail } } };
    if (b.query.includes('ProjectDetail')) return { data: { project } };
    if (b.query.includes('CountIssues')) return { data: { issues: { nodes: countNodes, pageInfo: { hasNextPage: false, endCursor: null } } } };
    return page(list);
  };
}

const page = (nodes) => ({ data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } });
const teams = { XCL: { ...DEFAULTS, noProjectDays: 0, archiveDir: 'Dev/x' } };
const settings = (vault = null, maxIssues = null) => ({ teams, vault, maxIssues });

test('main check: 候補がなければ EXIT_NONE、あれば 0', async () => {
  mockFetch(() => page([]));
  assert.equal(await main(['check'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: settings() }), EXIT_NONE);
  mockFetch(() => page([issue({})]));
  assert.equal(await main(['check'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: settings() }), 0);
});

test('main delete: --yes がなければ消さない。候補でない ID は消さない', async () => {
  const handler = linearMock();
  let calls = mockFetch(handler);
  await main(['delete', '--ids', 'XCL-1,XCL-9'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: settings() });
  assert.ok(!calls.some((c) => c.query.includes('issueDelete')));

  calls = mockFetch(handler);
  const out = [];
  const vault = mkdtempSync(join(tmpdir(), 'janitor-vault-'));
  await main(['delete', '--ids', 'XCL-1,XCL-9', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: (l) => out.push(l), settings: settings(vault) });
  const deletes = calls.filter((c) => c.query.includes('issueDelete'));
  assert.deepEqual(deletes.map((c) => c.variables.id), ['u1']);
  assert.ok(out.join('\n').includes('XCL-9'));
});

test('main: API キーをログに出さない', async () => {
  mockFetch(() => page([issue({})]));
  const out = [];
  await main(['check', '--json'], { env: { LINEAR_API_KEY: 'secret-123' }, log: (l) => out.push(l), settings: settings() });
  assert.ok(!out.join('\n').includes('secret-123'));
});

test('シンボリックリンク経由で実行しても動く', async () => {
  const { spawnSync } = await import('node:child_process');
  const { symlinkSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'janitor-link-'));
  const link = join(dir, 'kit');
  symlinkSync(new URL('../..', import.meta.url).pathname, link);
  const r = spawnSync(process.execPath, [join(link, 'ops/linear-janitor/janitor.mjs'), 'check'], {
    env: { ...process.env, LINEAR_API_KEY: 'k', LINEAR_JANITOR_CONFIG: '' },
    encoding: 'utf8',
  });
  // 中身が動けば、設定の場所がないエラーで 2 になる (何もせずに 0 で終わらない)
  assert.equal(r.status, 2);
  assert.match(r.stderr, /設定ファイルの場所がありません/);
});

test('loadSettings: vault は設定ファイルからの相対でもよい。archiveDir の既定は Linear/<チーム>', () => {
  const dir = mkdtempSync(join(tmpdir(), 'janitor-settings-'));
  const f = join(dir, 'c.json');
  writeFileSync(f, JSON.stringify({ teams: { XCL: {} } }));
  assert.deepEqual(loadSettings(f), { teams: { XCL: { ...DEFAULTS, archiveDir: 'Linear/XCL' } }, vault: null, maxIssues: null });
  writeFileSync(f, JSON.stringify({ teams: { XCL: { archiveDir: 'Dev/x' } }, vault: 'v', maxIssues: 200 }));
  const s = loadSettings(f);
  assert.equal(s.vault, join(dir, 'v'));
  assert.equal(s.teams.XCL.archiveDir, 'Dev/x');
  assert.equal(s.maxIssues, 200);
});

test('safeName: ファイル名に使えない文字を除き、長さを切る', () => {
  assert.equal(safeName('a/b:c?"d" [e]#f'), 'a b c d e f');
  assert.equal(safeName('x'.repeat(100)).length, 80);
  assert.equal(safeName('  '), 'untitled');
});

test('issueNotePath: Project の中は Project のフォルダ、なければ No Project/<年>', () => {
  const cfg = { archiveDir: 'Dev/x' };
  assert.equal(issueNotePath(cfg, issue({ identifier: 'XCL-2', project: { name: 'P/1' } })), 'Dev/x/Projects/P 1/XCL-2.md');
  assert.equal(issueNotePath(cfg, issue({ identifier: 'XCL-3' })), 'Dev/x/No Project/2026/XCL-3.md');
});

const detail = {
  id: 'u1', identifier: 'XCL-2', title: 'API "v2"', url: 'https://linear.app/x/XCL-2', description: '本文', createdAt: '2026-11-01T00:00:00Z',
  completedAt: '2026-11-20T00:00:00Z', canceledAt: null, state: { type: 'completed', name: 'Done' }, assignee: { name: 'A' },
  labels: { nodes: [{ name: 'backend' }] }, project: { id: 'p1', name: 'プロフィール' }, projectMilestone: { name: 'API' },
  parent: { identifier: 'XCL-1' }, children: { nodes: [{ identifier: 'XCL-3' }] },
  relations: { nodes: [{ type: 'related', relatedIssue: { identifier: 'XCL-48' } }, { type: 'blocks', relatedIssue: { identifier: 'XCL-5' } }] },
  inverseRelations: { nodes: [{ type: 'blocks', issue: { identifier: 'XCL-4' } }] },
  attachments: { nodes: [{ title: 'PR', url: 'https://github.com/o/r/pull/9' }] },
  comments: { nodes: [
    { body: '後', createdAt: '2026-11-03T00:00:00Z', user: { name: 'B' } },
    { body: '先', createdAt: '2026-11-02T00:00:00Z', user: null },
    { body: 'GitHub から', createdAt: '2026-11-04T00:00:00Z', user: null, externalUser: { name: 'gh-user' } },
    { body: 'This comment thread is synced to a corresponding [GitHub issue](https://x). All replies…', createdAt: '2026-11-01T00:00:00Z', user: null, botActor: { name: 'GitHub' } },
  ] },
};

test('issueNote: frontmatter に Project・親子・関連をリンクで書き、コメントを古い順に並べる', () => {
  const md = issueNote(detail, { team: 'XCL', cfg: { archiveDir: 'Dev/x' }, reason: 'r', archivedAt: '2026-11-28T00:00:00Z' });
  assert.ok(md.startsWith('---\ntype: linear-issue\n'));
  assert.match(md, /^title: "API \\"v2\\""$/m);
  assert.match(md, /^project: "\[\[Dev\/x\/Projects\/プロフィール\/プロフィール\|プロフィール\]\]"$/m);
  assert.match(md, /^parent: "\[\[XCL-1\]\]"$/m);
  assert.match(md, /^children: \["\[\[XCL-3\]\]"\]$/m);
  assert.match(md, /^related: \["\[\[XCL-48\]\]"\]$/m);
  assert.match(md, /^blocks: \["\[\[XCL-5\]\]"\]$/m);
  assert.match(md, /^blocked_by: \["\[\[XCL-4\]\]"\]$/m);
  assert.match(md, /^links: \["https:\/\/github.com\/o\/r\/pull\/9"\]$/m);
  assert.match(md, /^closed: 2026-11-20$/m);
  assert.match(md, /# XCL-2 API "v2"\n\n本文/);
  assert.ok(md.indexOf('先') < md.indexOf('後'));
  assert.match(md, /### 不明 · 2026-11-02/);
  assert.match(md, /### gh-user · 2026-11-04/); // GitHub からの返信は残す
  assert.ok(!md.includes('This comment thread is synced')); // 同期の知らせは残さない
});

const projectData = {
  name: 'プロフィール', description: '', content: '## 目的\n作る', url: 'https://linear.app/p', startedAt: '2026-11-01T00:00:00Z', completedAt: '2026-11-27T00:00:00Z',
  canceledAt: null, status: { name: 'Completed' },
  projectMilestones: { nodes: [{ name: '画面', sortOrder: 2 }, { name: 'API', sortOrder: 1 }] },
  issues: { nodes: [
    { identifier: 'XCL-3', title: '子', state: { name: 'Done' }, parent: { identifier: 'XCL-1' }, projectMilestone: { name: 'API' } },
    { identifier: 'XCL-1', title: '親', state: { name: 'Done' }, parent: null, projectMilestone: { name: 'API' } },
    { identifier: 'XCL-2', title: '画面', state: { name: 'Canceled' }, parent: null, projectMilestone: { name: '画面' } },
    { identifier: 'XCL-9', title: 'なし', state: { name: 'Done' }, parent: { identifier: 'XCL-100' }, projectMilestone: null },
  ] },
};

test('projectNote: マイルストーンの順に並べ、サブ Issue を字下げする。説明を残す', () => {
  const md = projectNote(projectData, { team: 'XCL', archivedAt: '2026-11-28T00:00:00Z' });
  assert.match(md, /^type: linear-project$/m);
  assert.match(md, /## 説明\n\n## 目的\n作る/);
  const api = md.indexOf('### API');
  const screen = md.indexOf('### 画面');
  const none = md.indexOf('### マイルストーンなし');
  assert.ok(api > 0 && api < screen && screen < none);
  assert.ok(md.includes('- [[XCL-1]] 親 (Done)\n  - [[XCL-3]] 子 (Done)'));
  assert.ok(md.includes('- [[XCL-9]] なし (Done)')); // 親が Project の外なら、上の段に置く
  assert.ok(!md.includes('## ボード')); // cfg がなければ、ボードを埋め込まない
  const withBoard = projectNote(projectData, { team: 'XCL', archivedAt: '2026-11-28T00:00:00Z', cfg: { archiveDir: 'Dev/x' } });
  assert.ok(withBoard.includes('![[Dev/x/Linear.base#この Project のボード]]'));
});

test('main delete --yes: vault に Issue と Project のノートを書いてから消す', async () => {
  const vault = mkdtempSync(join(tmpdir(), 'janitor-vault-'));
  const list = [issue({ id: 'u1', identifier: 'XCL-2', project: { id: 'p1', name: 'プロフィール', status: { type: 'completed' } } })];
  const handler = linearMock({ list, detail, project: projectData });
  const order = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes('issueDelete')) order.push(`delete:${existsSync(join(vault, 'Dev/x/Projects/プロフィール/XCL-2.md'))}`);
    return { ok: true, status: 200, json: async () => handler(body) };
  };
  assert.equal(await main(['delete', '--ids', 'XCL-2', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: settings(vault) }), 0);
  assert.deepEqual(order, ['delete:true']);
  assert.match(readFileSync(join(vault, 'Dev/x/Projects/プロフィール/プロフィール.md'), 'utf8'), /\[\[XCL-1\]\] 親/);
  // Bases の定義を作る。人が書き換えたものは上書きしない
  const base = join(vault, 'Dev/x/Linear.base');
  assert.match(readFileSync(base, 'utf8'), /type: kanban/);
  writeFileSync(base, 'mine');
  await main(['delete', '--ids', 'XCL-2', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: settings(vault) });
  assert.equal(readFileSync(base, 'utf8'), 'mine');
});

test('main delete --yes: vault がない・設定されていない・書けないときは、何も消さない', async () => {
  const blocker = join(mkdtempSync(join(tmpdir(), 'janitor-block-')), 'file');
  writeFileSync(blocker, 'x');
  const badTeams = { XCL: { ...teams.XCL, archiveDir: 'file/sub' } }; // ファイルの下にはフォルダを作れない
  for (const s of [settings(null), settings('/no/such/vault'), { teams: badTeams, vault: join(blocker, '..'), maxIssues: null }]) {
    const calls = mockFetch(linearMock());
    await assert.rejects(() => main(['delete', '--ids', 'XCL-1', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, settings: s }));
    assert.ok(!calls.some((c) => c.query.includes('issueDelete')));
  }
});

test('main count: 数と、上限までの空きを出す', async () => {
  const countNodes = [{ state: { type: 'started' } }, { state: { type: 'completed' } }, { state: { type: 'backlog' } }];
  mockFetch(linearMock({ countNodes }));
  const out = [];
  assert.equal(await main(['count', '--json'], { env: { LINEAR_API_KEY: 'k' }, log: (l) => out.push(l), settings: settings(null, 5) }), 0);
  assert.deepEqual(JSON.parse(out[0]), { total: 3, open: 2, closed: 1, maxIssues: 5, room: 2 });
});
