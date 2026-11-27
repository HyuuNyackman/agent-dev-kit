import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { candidateReason, DEFAULTS, EXIT_NONE, loadApiKey, loadConfig, loadSettings, main, parseArgs, selectCandidates, toCsv } from './janitor.mjs';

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

const page = (nodes) => ({ data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } });
const teams = { XCL: { ...DEFAULTS, noProjectDays: 0 } };

test('main check: 候補がなければ EXIT_NONE、あれば 0', async () => {
  mockFetch(() => page([]));
  assert.equal(await main(['check'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, teams }), EXIT_NONE);
  mockFetch(() => page([issue({})]));
  assert.equal(await main(['check'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, teams }), 0);
});

test('main delete: --yes がなければ消さない。候補でない ID は消さない', async () => {
  const handler = (b) => (b.query.includes('issueDelete') ? { data: { issueDelete: { success: true } } } : page([issue({ id: 'u1', identifier: 'XCL-1' })]));
  let calls = mockFetch(handler);
  await main(['delete', '--ids', 'XCL-1,XCL-9'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, teams });
  assert.ok(!calls.some((c) => c.query.includes('issueDelete')));

  calls = mockFetch(handler);
  const out = [];
  const exportDir = mkdtempSync(join(tmpdir(), 'janitor-export-'));
  await main(['delete', '--ids', 'XCL-1,XCL-9', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: (l) => out.push(l), teams, exportDir });
  const deletes = calls.filter((c) => c.query.includes('issueDelete'));
  assert.deepEqual(deletes.map((c) => c.variables.id), ['u1']);
  assert.ok(out.join('\n').includes('XCL-9'));
});

test('main: API キーをログに出さない', async () => {
  mockFetch(() => page([issue({})]));
  const out = [];
  await main(['check', '--json'], { env: { LINEAR_API_KEY: 'secret-123' }, log: (l) => out.push(l), teams });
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

test('toCsv: BOM・見出し・カンマや改行や引用符を含む値を正しく書く', () => {
  const csv = toCsv([
    { reason: 'r', issue: issue({ identifier: 'XCL-1', title: 'a, "b"', description: '1行目\n2行目', url: 'https://x', createdAt: '2026-11-01T00:00:00Z' }) },
  ]);
  assert.ok(csv.startsWith('\uFEFF'));
  const [head, row] = csv.slice(1).split('\r\n');
  assert.equal(head, 'identifier,title,state,project,labels,assignee,createdAt,closedAt,url,reason,description');
  assert.ok(row.startsWith('XCL-1,"a, ""b""",'));
  assert.ok(csv.includes('"1行目\n2行目"'));
});

test('loadSettings: 書き出し先の既定は、設定ファイルと同じフォルダの exports/', () => {
  const dir = mkdtempSync(join(tmpdir(), 'janitor-settings-'));
  const f = join(dir, 'c.json');
  writeFileSync(f, JSON.stringify({ teams: { XCL: {} } }));
  assert.equal(loadSettings(f).exportDir, join(dir, 'exports'));
  writeFileSync(f, JSON.stringify({ teams: { XCL: {} }, exportDir: 'out' }));
  assert.equal(loadSettings(f).exportDir, join(dir, 'out'));
});

test('main delete --yes: 消す前に CSV を書き、その中に消す Issue がある', async () => {
  const order = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes('issueDelete')) order.push(`delete:${readdirSync(exportDir).length}`);
    const data = body.query.includes('issueDelete') ? { data: { issueDelete: { success: true } } } : page([issue({ id: 'u1', identifier: 'XCL-1' })]);
    return { ok: true, status: 200, json: async () => data };
  };
  const exportDir = mkdtempSync(join(tmpdir(), 'janitor-export-'));
  await main(['delete', '--ids', 'XCL-1', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, teams, exportDir });
  const files = readdirSync(exportDir);
  assert.equal(files.length, 1);
  assert.match(readFileSync(join(exportDir, files[0]), 'utf8'), /XCL-1/);
  assert.deepEqual(order, ['delete:1']); // 消すときには、もう書き出してある
});

test('main delete --yes: 書き出せなければ、何も消さない', async () => {
  const calls = mockFetch((b) => (b.query.includes('issueDelete') ? { data: { issueDelete: { success: true } } } : page([issue({ id: 'u1', identifier: 'XCL-1' })])));
  const blocker = join(mkdtempSync(join(tmpdir(), 'janitor-block-')), 'file');
  writeFileSync(blocker, 'x'); // ファイルの下にはフォルダを作れない
  await assert.rejects(() => main(['delete', '--ids', 'XCL-1', '--yes'], { env: { LINEAR_API_KEY: 'k' }, log: () => {}, teams, exportDir: join(blocker, 'exports') }));
  assert.ok(!calls.some((c) => c.query.includes('issueDelete')));
});
