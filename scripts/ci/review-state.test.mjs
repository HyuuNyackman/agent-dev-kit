// node --test scripts/ci/ で実行する (jest の対象外)。
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { judge, plan, reviewsOf } from './review-state.mjs';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const HEAD = 'c'.repeat(40);

let clock = 0;
function review(sha, result, { login = 'claude[bot]', body } = {}) {
  clock += 1;
  return {
    user: { login },
    created_at: new Date(Date.UTC(2026, 10, 29, 0, clock)).toISOString(),
    body: body ?? `## Code review\n\n本文\n\n<!-- claude-review: sha=${sha} result=${result} -->`,
  };
}
const always = () => true;
const never = () => false;

test('reviewsOf: claude の bot が投稿した、しるしのあるレビューだけを古い順に返す', () => {
  const comments = [
    review(B, 'clean'),
    review(A, 'clean', { login: 'HyuuNyackman' }), // 人やワーカーの token
    review(A, 'clean', {
      body: `前置き\n## Code review\n<!-- claude-review: sha=${A} result=clean -->`,
    }),
    review(A, 'clean', { body: '## Code review\n\nNo issues found.' }), // しるしがない (古い形)
    review(A, 'issues'),
  ];
  assert.deepEqual(
    reviewsOf(comments).map((r) => [r.sha, r.result]),
    [
      [B, 'clean'],
      [A, 'issues'],
    ],
  );
});

test('plan: レビューがまだなければ、全体をレビューする', () => {
  assert.deepEqual(plan({ comments: [], headSha: HEAD, isAncestor: always }), {
    skip: false,
    since: null,
  });
});

test('plan: head のレビューがもうあれば、レビューを走らせない', () => {
  const comments = [review(HEAD, 'issues')];
  assert.deepEqual(plan({ comments, headSha: HEAD, isAncestor: always }), { skip: true });
});

test('plan: 前のレビューが clean で祖先なら、その SHA からの差分だけをレビューする', () => {
  const comments = [review(A, 'issues'), review(B, 'clean')];
  assert.deepEqual(plan({ comments, headSha: HEAD, isAncestor: always }), {
    skip: false,
    since: B,
  });
});

test('plan: 一番新しいレビューに指摘があれば、前に clean があっても全体をレビューする', () => {
  const comments = [review(A, 'clean'), review(B, 'issues')];
  assert.deepEqual(plan({ comments, headSha: HEAD, isAncestor: always }), {
    skip: false,
    since: null,
  });
});

test('plan: 前の SHA が祖先でなければ (force-push)、全体をレビューする', () => {
  const comments = [review(A, 'clean')];
  assert.deepEqual(plan({ comments, headSha: HEAD, isAncestor: never }), {
    skip: false,
    since: null,
  });
});

test('judge: head のレビューが clean なら通す', () => {
  assert.equal(judge({ comments: [review(HEAD, 'clean')], headSha: HEAD }).ok, true);
});

test('judge: head のレビューに指摘があれば落とす', () => {
  const result = judge({ comments: [review(HEAD, 'issues')], headSha: HEAD });
  assert.equal(result.ok, false);
  assert.match(result.message, /指摘があります/);
});

test('judge: 前のコミットの clean では、head を通さない', () => {
  const result = judge({ comments: [review(A, 'clean')], headSha: HEAD });
  assert.equal(result.ok, false);
  assert.match(result.message, /見つかりません/);
});

test('judge: 同じ SHA のレビューが複数あれば、新しいほうで決める', () => {
  const comments = [review(HEAD, 'issues'), review(HEAD, 'clean')];
  assert.equal(judge({ comments, headSha: HEAD }).ok, true);
});
