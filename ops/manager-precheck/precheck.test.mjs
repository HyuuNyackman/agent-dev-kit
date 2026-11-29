import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXIT_NONE, isReady, main, parseArgs, pendingItems } from './precheck.mjs';

const env = { LINEAR_API_KEY: 'k' };
const settings = (maxIssues = null) => ({ teams: { ABC: {} }, vault: null, maxIssues });
const started = { name: 'P', status: { type: 'started' } };
const planned = { name: 'Q', status: { type: 'planned' } };

const issue = (over) => ({
  identifier: 'ABC-1',
  title: 'A',
  state: { type: 'unstarted', name: 'Todo' },
  labels: { nodes: [] },
  project: started,
  ...over,
});
const project = (over) => ({ name: 'P', content: '', description: '', status: { type: 'started' }, teams: { nodes: [{ key: 'ABC' }] }, ...over });
const page = (key, nodes) => ({ data: { [key]: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } });

// Linear の API のまね。絞り込みはしない (precheck が手元でも確かめることを見るため)。
function mockLinear({ issues = [], projects = [], total = 0, error = null } = {}) {
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (error) return { ok: false, status: 500, json: async () => ({ errors: [{ message: error }] }) };
    let data;
    if (body.query.includes('PrecheckIssues')) data = page('issues', issues);
    else if (body.query.includes('PrecheckProjects')) data = page('projects', projects);
    else if (body.query.includes('CountIssues')) data = page('issues', Array.from({ length: total }, () => ({ state: { type: 'started' } })));
    else throw new Error(`知らない query: ${body.query}`);
    return { ok: true, status: 200, json: async () => data };
  };
  return calls;
}

const run = (argv = [], s = settings(), out = []) => main(argv, { env, log: (l) => out.push(l), settings: s });

test('In Progress の Project に、起動してよい Issue があると 0', async () => {
  mockLinear({ issues: [issue({}), issue({ identifier: 'ABC-2', state: { type: 'backlog', name: 'Backlog' } })] });
  const out = [];
  assert.equal(await run(['--json'], settings(), out), 0);
  const r = JSON.parse(out[0]);
  assert.equal(r.wake, true);
  assert.deepEqual(r.ready.map((i) => i.identifier), ['ABC-1', 'ABC-2']);
});

test('Issue がすべて human:* 付きか、着手済みなら 3', async () => {
  mockLinear({
    issues: [
      issue({ labels: { nodes: [{ name: 'human:decision' }] } }),
      issue({ identifier: 'ABC-2', labels: { nodes: [{ name: 'human:task' }, { name: 'local-db' }] } }),
      issue({ identifier: 'ABC-3', state: { type: 'started', name: 'In Progress' } }),
      issue({ identifier: 'ABC-4', state: { type: 'completed', name: 'Done' } }),
    ],
  });
  assert.equal(await run(), EXIT_NONE);
});

test('Planned の Project の Issue は数えない', async () => {
  mockLinear({ issues: [issue({ project: planned })], projects: [project({ status: { type: 'planned' }, content: '- 未作成: X' })] });
  assert.equal(await run(), EXIT_NONE);
});

test('未作成: が残り、空きがあると 0。空きがなければ 3', async () => {
  const projects = [project({ content: '## Issue\n\n- ABC-1 済み\n- 未作成: ログイン — 目的: ...' })];
  mockLinear({ projects, total: 4 });
  const out = [];
  assert.equal(await run(['--json'], settings(5), out), 0);
  assert.deepEqual(JSON.parse(out[0]).pending, [{ project: 'P', count: 1 }]);
  assert.equal(JSON.parse(out[0]).room, 1);

  mockLinear({ projects, total: 5 });
  assert.equal(await run([], settings(5)), EXIT_NONE);
  mockLinear({ projects, total: 9 });
  assert.equal(await run([], settings(5)), EXIT_NONE);
});

test('未作成: が残り、maxIssues がなければ空きはあるものとして 0。説明が description だけでも読む', async () => {
  mockLinear({ projects: [project({ content: null, description: '- 未作成：X' })] });
  assert.equal(await run([], settings(null)), 0);
});

test('ほかのチームの Project の 未作成: は見ない', async () => {
  mockLinear({ projects: [project({ teams: { nodes: [{ key: 'OTHER' }] }, content: '- 未作成: X' })] });
  assert.equal(await run([], settings(null)), EXIT_NONE);
});

test('Issue の絞り込みに、設定か --team のチームを渡す', async () => {
  let calls = mockLinear();
  await run([], { teams: { ABC: {}, DEF: {} }, maxIssues: null });
  assert.deepEqual(calls[0].variables.teams, ['ABC', 'DEF']);
  calls = mockLinear();
  await run(['--team', 'DEF'], { teams: { ABC: {}, DEF: {} }, maxIssues: null });
  assert.deepEqual(calls[0].variables.teams, ['DEF']);
  await assert.rejects(run(['--team', 'ZZZ']), /設定にないチーム/);
});

test('API がエラーなら例外 (CLI では 2)', async () => {
  mockLinear({ error: 'rate limited' });
  await assert.rejects(run(), /Linear の API がエラー/);
});

test('エラーは、コマンドとしては 2 で終わる (シンボリックリンク経由でも動く)', () => {
  // 実際の API には問い合わせないよう、API キーのないエラーで終わり方を見る。API のエラーも同じく例外から 2 になる
  const dir = mkdtempSync(join(tmpdir(), 'precheck-'));
  const config = join(dir, 'c.json');
  writeFileSync(config, JSON.stringify({ teams: { ABC: {} } }));
  const link = join(dir, 'kit');
  symlinkSync(new URL('../..', import.meta.url).pathname, link);
  const r = spawnSync(process.execPath, [join(link, 'ops/manager-precheck/precheck.mjs'), '--config', config], {
    env: { ...process.env, LINEAR_API_KEY: '', LINEAR_API_KEY_FILE: join(dir, 'none') },
    encoding: 'utf8',
  });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /API キー/);
});

test('isReady: Backlog・Todo で human:* がないものだけ', () => {
  assert.equal(isReady(issue({})), true);
  assert.equal(isReady(issue({ state: { type: 'backlog' } })), true);
  for (const type of ['triage', 'started', 'completed', 'canceled']) assert.equal(isReady(issue({ state: { type } })), false);
  assert.equal(isReady(issue({ labels: { nodes: [{ name: 'local-db' }] } })), true);
});

test('pendingItems: 一覧の 未作成: の行だけを数える', () => {
  assert.equal(pendingItems('- 未作成: A\n* 未作成：B\n1. 未作成: C\n- ABC-1 済み\n「未作成:」で始める説明'), 3);
  assert.equal(pendingItems(null), 0);
});

test('parseArgs', () => {
  assert.deepEqual(parseArgs(['--config', '/a.json', '--team', 'ABC,DEF', '--json']), { config: '/a.json', teams: ['ABC', 'DEF'], json: true });
  assert.throws(() => parseArgs(['check']), /使い方/);
});
