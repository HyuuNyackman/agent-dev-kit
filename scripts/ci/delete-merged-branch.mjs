// マージした PR の head のブランチを消す。後片付け (Preview の削除など) の後のステップで呼ぶ。
//
//   node scripts/ci/delete-merged-branch.mjs
//
// 環境変数:
//   GITHUB_EVENT_PATH    pull_request (closed) のイベントの JSON
//   GITHUB_REPOSITORY    このリポジトリ (owner/name)
//   PROTECTED_BRANCHES   消さないブランチ (空白区切り、既定 `develop main`)
//   GH_TOKEN             contents: write を持つ token (gh が読む)
//
// 消さないもの: マージせずに閉じた PR、守るブランチ、fork の PR (head が別のリポジトリ)。
// もう消えている (Reference does not exist) ときは成功。それ以外のエラーで失敗する。
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_PROTECTED = ['develop', 'main'];

/** 空白区切りの文字列を、ブランチ名の配列にする。空なら既定。 */
export function parseProtected(value) {
  const names = (value ?? '').split(/\s+/).filter(Boolean);
  return names.length > 0 ? names : DEFAULT_PROTECTED;
}

/** イベントの PR から、消すかを決める。{ delete, ref, reason } を返す。 */
export function decide({ pullRequest, repo, protectedBranches = DEFAULT_PROTECTED }) {
  if (!pullRequest) return { delete: false, reason: 'PR のイベントではありません。' };
  const ref = pullRequest.head?.ref ?? '';
  if (!pullRequest.merged) return { delete: false, ref, reason: `マージせずに閉じた PR です: ${ref}` };
  if (!ref) return { delete: false, ref, reason: 'head のブランチがわかりません。' };
  const headRepo = pullRequest.head?.repo?.full_name;
  if (headRepo !== repo) return { delete: false, ref, reason: `fork の PR です: ${headRepo ?? '(消えた fork)'}:${ref}` };
  if (protectedBranches.includes(ref)) return { delete: false, ref, reason: `守るブランチです: ${ref}` };
  return { delete: true, ref, reason: `マージした PR のブランチです: ${ref}` };
}

/** ref を消す API のパス。ブランチ名の `/` は区切りのまま残す。 */
export function refPath(repo, ref) {
  return `repos/${repo}/git/refs/heads/${ref.split('/').map(encodeURIComponent).join('/')}`;
}

/**
 * ブランチを消す。deleteRef(path) は { ok, output } を返す関数 (既定は gh api)。
 * { ok, message } を返す。もう消えているときは ok。
 */
export async function deleteBranch({ repo, ref, deleteRef = ghDelete }) {
  const { ok, output } = await deleteRef(refPath(repo, ref));
  if (ok) return { ok: true, message: `消した: ${ref}` };
  if (/Reference does not exist/.test(output)) return { ok: true, message: `もう消えている: ${ref}` };
  return { ok: false, message: `消せなかった: ${ref}\n${output}` };
}

function ghDelete(path) {
  return new Promise((resolve) => {
    execFile('gh', ['api', '-X', 'DELETE', path], (error, stdout, stderr) => {
      resolve({ ok: !error, output: `${stdout}${stderr}`.trim() || String(error?.message ?? '') });
    });
  });
}

async function main() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const repo = process.env.GITHUB_REPOSITORY;
  const decision = decide({
    pullRequest: event.pull_request,
    repo,
    protectedBranches: parseProtected(process.env.PROTECTED_BRANCHES),
  });
  if (!decision.delete) {
    console.log(`消さない: ${decision.reason}`);
    return;
  }
  const result = await deleteBranch({ repo, ref: decision.ref });
  console.log(result.message);
  if (!result.ok) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
