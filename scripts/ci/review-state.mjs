// Claude のレビューの状態を、PR のコメントから読む。
//
//   node scripts/ci/review-state.mjs plan  <head の SHA> < コメントの JSON   # どこからレビューするかを決める
//   node scripts/ci/review-state.mjs judge <head の SHA> < コメントの JSON   # レビューの結果で、チェックの成否を決める
//
// コメントの JSON は `gh api --paginate --slurp repos/<repo>/issues/<N>/comments` の出力 (ページごとの配列の配列)。
// ページに分けない 1 つの配列も受ける。
//
// レビューのコメント: claude の bot が投稿し、「## Code review」で始まり、次のしるしを含むもの。
//   <!-- claude-review: sha=<40 桁の SHA> result=clean|issues -->
// しるしで、どのコミットをレビューしたかと、結果を表す。人やワーカーの token で投稿したコメントは、
// 投稿者が claude にならないので数えない。
//
// plan の出力 (GITHUB_OUTPUT に追記する形):
//   skip=true            head の SHA のレビューがもうある (再実行)。レビューは走らせず、judge だけを行う
//   since=<SHA>          前のレビューが指摘なし (clean) で、その SHA が head の祖先。その SHA からの差分だけをレビューする
//   since=               それ以外。PR の全体をレビューする
//                        (前のレビューに指摘があった、レビューがまだない、force-push で前の SHA が祖先でない)
// judge: head の SHA のレビューが clean なら exit 0。ない、または issues なら exit 1。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;
const MARKER = /<!--\s*claude-review:\s*sha=([0-9a-f]{40})\s+result=(clean|issues)\s*-->/;

/** レビューのコメントを、投稿の古い順に { sha, result, createdAt } で返す。 */
export function reviewsOf(comments) {
  return comments
    .filter((c) => /^claude/.test(c.user?.login ?? ''))
    .filter((c) => (c.body ?? '').startsWith('## Code review'))
    .map((c) => {
      const m = (c.body ?? '').match(MARKER);
      return m ? { sha: m[1], result: m[2], createdAt: Date.parse(c.created_at) } : null;
    })
    .filter((r) => r !== null)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * どこからレビューするかを決める。
 * @param {{ comments: object[], headSha: string, isAncestor: (sha: string) => boolean }} input
 * @returns {{ skip: true } | { skip: false, since: string | null }}
 */
export function plan({ comments, headSha, isAncestor }) {
  const reviews = reviewsOf(comments);
  if (reviews.some((r) => r.sha === headSha)) return { skip: true };

  // 一番新しいレビューだけを見る。それに指摘があれば、直っているかを含めて全体を見直す。
  const last = reviews.at(-1);
  if (last && last.result === 'clean' && isAncestor(last.sha)) {
    return { skip: false, since: last.sha };
  }
  return { skip: false, since: null };
}

/**
 * レビューの結果で、チェックの成否を決める。
 * @returns {{ ok: boolean, message: string }}
 */
export function judge({ comments, headSha }) {
  const review = reviewsOf(comments)
    .filter((r) => r.sha === headSha)
    .at(-1);

  if (!review) {
    return {
      ok: false,
      message:
        `このコミット (${headSha.slice(0, 7)}) のレビューのコメントが見つかりません。` +
        ' workflow のファイルを変える PR では、claude-code-action が workflow の検証で動かない (仕様)。' +
        ' その場合は、人が内容を確認してマージしてください。それ以外のときは、ワークフローを再実行し、' +
        '続くときはジョブのログで Claude の実行を確かめてください。',
    };
  }
  if (review.result === 'clean') {
    return { ok: true, message: 'レビューの指摘はありません' };
  }
  return {
    ok: false,
    message:
      'レビューに指摘があります。PR のコメント (インラインのコメントを含む) を確認してください',
  };
}

function isAncestorInGit(sha, headSha) {
  if (!SHA.test(sha)) return false;
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, headSha], { stdio: 'ignore' });
    return true;
  } catch {
    return false; // 祖先でない、または (force-push などで) コミットがない
  }
}

function main() {
  const [command, headSha] = process.argv.slice(2);
  if (!['plan', 'judge'].includes(command) || !SHA.test(headSha ?? '')) {
    console.error(
      '::error::使い方: review-state.mjs plan|judge <head の SHA (40 桁)> < コメントの JSON',
    );
    process.exit(1);
  }
  const comments = JSON.parse(readFileSync(0, 'utf8')).flat();

  if (command === 'plan') {
    const result = plan({ comments, headSha, isAncestor: (sha) => isAncestorInGit(sha, headSha) });
    if (result.skip) {
      console.log('skip=true');
    } else {
      console.log('skip=false');
      console.log(`since=${result.since ?? ''}`);
    }
    return;
  }

  const result = judge({ comments, headSha });
  if (result.ok) {
    console.log(result.message);
  } else {
    console.error(`::error::${result.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
