// node --test scripts/ci/ で実行する (jest の対象外)。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { decide, deleteBranch, parseProtected, refPath } from './delete-merged-branch.mjs';

const REPO = 'my-org/my-project';

function pr({ merged = true, ref = 'feature/x', headRepo = REPO } = {}) {
  return { merged, head: { ref, repo: headRepo === null ? null : { full_name: headRepo } } };
}

test('マージした PR、head が feature/x: 消す', () => {
  const d = decide({ pullRequest: pr(), repo: REPO });
  assert.equal(d.delete, true);
  assert.equal(d.ref, 'feature/x');
});

test('マージせずに閉じた PR: 消さない', () => {
  assert.equal(decide({ pullRequest: pr({ merged: false }), repo: REPO }).delete, false);
});

test('head が develop: 消さない', () => {
  assert.equal(decide({ pullRequest: pr({ ref: 'develop' }), repo: REPO }).delete, false);
  assert.equal(decide({ pullRequest: pr({ ref: 'main' }), repo: REPO }).delete, false);
});

test('守るブランチは入力で変えられる', () => {
  const protectedBranches = parseProtected('main release');
  assert.deepEqual(protectedBranches, ['main', 'release']);
  assert.equal(decide({ pullRequest: pr({ ref: 'release' }), repo: REPO, protectedBranches }).delete, false);
  assert.equal(decide({ pullRequest: pr({ ref: 'develop' }), repo: REPO, protectedBranches }).delete, true);
});

test('守るブランチの入力が空なら develop main', () => {
  assert.deepEqual(parseProtected(''), ['develop', 'main']);
  assert.deepEqual(parseProtected(undefined), ['develop', 'main']);
});

test('fork の PR: 消さない', () => {
  assert.equal(decide({ pullRequest: pr({ headRepo: 'someone/my-project' }), repo: REPO }).delete, false);
  assert.equal(decide({ pullRequest: pr({ headRepo: null }), repo: REPO }).delete, false);
});

test('PR のイベントでなければ消さない', () => {
  assert.equal(decide({ pullRequest: undefined, repo: REPO }).delete, false);
});

test('ref のパスは / を残し、ほかの文字はエンコードする', () => {
  assert.equal(refPath(REPO, 'feature/abc-12'), `repos/${REPO}/git/refs/heads/feature/abc-12`);
  assert.equal(refPath(REPO, 'a#b'), `repos/${REPO}/git/refs/heads/a%23b`);
});

test('消せたら成功', async () => {
  let called;
  const r = await deleteBranch({
    repo: REPO,
    ref: 'feature/x',
    deleteRef: async (path) => ((called = path), { ok: true, output: '' }),
  });
  assert.equal(r.ok, true);
  assert.equal(called, `repos/${REPO}/git/refs/heads/feature/x`);
});

test('もう消えている: 成功', async () => {
  const r = await deleteBranch({
    repo: REPO,
    ref: 'feature/x',
    deleteRef: async () => ({ ok: false, output: 'gh: Reference does not exist (HTTP 422)' }),
  });
  assert.equal(r.ok, true);
  assert.match(r.message, /もう消えている/);
});

test('権限がない (403): 失敗', async () => {
  const r = await deleteBranch({
    repo: REPO,
    ref: 'feature/x',
    deleteRef: async () => ({ ok: false, output: 'gh: Resource not accessible by integration (HTTP 403)' }),
  });
  assert.equal(r.ok, false);
  assert.match(r.message, /HTTP 403/);
});
