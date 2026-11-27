import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cycleFilter, localDate, main, parseArgs, partitionIssues, pickTargetState } from './approve-cycle.mjs';

test('localDate: UTC の日時を、指定のタイムゾーンの日付にする', () => {
  assert.equal(localDate('2026-11-27T15:00:00.000Z', 'Asia/Tokyo'), '2026-11-28');
  assert.equal(localDate('2026-11-27T15:00:00.000Z', 'UTC'), '2026-11-27');
});

test('parseArgs: 既定は次の Cycle・Todo・確認だけ', () => {
  assert.deepEqual(parseArgs(['--team', 'XCL']), { team: 'XCL', cycle: 'next', state: 'Todo', yes: false });
});

test('parseArgs: --yes と --cycle を読む', () => {
  const args = parseArgs(['--team', 'XCL', '--cycle', '3', '--yes']);
  assert.equal(args.cycle, '3');
  assert.equal(args.yes, true);
});

test('parseArgs: --team がなければエラー', () => {
  assert.throws(() => parseArgs([]), /--team/);
});

test('parseArgs: --cycle の不正な値はエラー', () => {
  assert.throws(() => parseArgs(['--team', 'XCL', '--cycle', 'last']), /--cycle/);
});

test('parseArgs: 知らないオプションはエラー', () => {
  assert.throws(() => parseArgs(['--team', 'XCL', '--force']), /知らないオプション/);
});

test('cycleFilter: next・current・番号', () => {
  assert.deepEqual(cycleFilter('XCL', 'next').isNext, { eq: true });
  assert.deepEqual(cycleFilter('XCL', 'current').isActive, { eq: true });
  assert.deepEqual(cycleFilter('XCL', '4').number, { eq: 4 });
  assert.deepEqual(cycleFilter('XCL', 'next').team, { key: { eq: 'XCL' } });
});

test('partitionIssues: human:* の付いた Issue を分ける', () => {
  const issues = [
    { identifier: 'XCL-1', labels: { nodes: [{ name: 'frontend' }] } },
    { identifier: 'XCL-2', labels: { nodes: [{ name: 'human:task' }] } },
    { identifier: 'XCL-3', labels: { nodes: [{ name: 'human:decision' }, { name: 'db' }] } },
    { identifier: 'XCL-4', labels: { nodes: [] } },
  ];
  const { approve, skipped } = partitionIssues(issues);
  assert.deepEqual(approve.map((i) => i.identifier), ['XCL-1', 'XCL-4']);
  assert.deepEqual(skipped.map((i) => [i.identifier, i.reason]), [
    ['XCL-2', 'human:task'],
    ['XCL-3', 'human:decision'],
  ]);
});

test('pickTargetState: 名前が一致するものを選び、なければ未着手の型', () => {
  const states = [
    { id: 'b', name: 'Backlog', type: 'backlog' },
    { id: 't', name: 'Todo', type: 'unstarted' },
  ];
  assert.equal(pickTargetState(states, 'Todo').id, 't');
  assert.equal(pickTargetState(states, 'Ready').id, 't');
  assert.throws(() => pickTargetState([{ id: 'b', name: 'Backlog', type: 'backlog' }], 'Todo'), /見つかりません/);
});

function mockFetch(responses) {
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ body, headers: init.headers });
    const next = responses.shift();
    return { ok: true, status: 200, json: async () => next(body) };
  };
  return calls;
}

const cycleRes = () => ({ data: { cycles: { nodes: [{ id: 'c1', number: 2, name: null, startsAt: '2026-12-04T15:00:00Z', endsAt: '2026-12-11T15:00:00Z' }] } } });
const issuesRes = () => ({
  data: {
    teams: { nodes: [{ states: { nodes: [{ id: 'todo', name: 'Todo', type: 'unstarted' }] } }] },
    issues: {
      nodes: [
        { id: 'i1', identifier: 'XCL-1', title: 'A', labels: { nodes: [] } },
        { id: 'i2', identifier: 'XCL-2', title: 'B', labels: { nodes: [{ name: 'human:task' }] } },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
  },
});

test('main: --yes がなければ何も変えない', async () => {
  const calls = mockFetch([cycleRes, issuesRes]);
  const out = [];
  const code = await main(['--team', 'XCL'], { LINEAR_API_KEY: 'k' }, (l) => out.push(l));
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.ok(!calls.some((c) => c.body.query.includes('issueUpdate')));
  assert.ok(out.join('\n').includes('--yes'));
});

test('main: --yes で、human:* 以外だけを Todo にする', async () => {
  const calls = mockFetch([cycleRes, issuesRes, () => ({ data: { issueUpdate: { success: true } } })]);
  const code = await main(['--team', 'XCL', '--yes'], { LINEAR_API_KEY: 'k' }, () => {});
  assert.equal(code, 0);
  const updates = calls.filter((c) => c.body.query.includes('issueUpdate'));
  assert.deepEqual(updates.map((c) => c.body.variables), [{ id: 'i1', stateId: 'todo' }]);
});

test('main: API キーをログに出さない', async () => {
  mockFetch([cycleRes, issuesRes]);
  const out = [];
  await main(['--team', 'XCL'], { LINEAR_API_KEY: 'secret-key-123' }, (l) => out.push(l));
  assert.ok(!out.join('\n').includes('secret-key-123'));
});

test('main: LINEAR_API_KEY がなければエラー', async () => {
  await assert.rejects(() => main(['--team', 'XCL'], {}, () => {}), /LINEAR_API_KEY/);
});
