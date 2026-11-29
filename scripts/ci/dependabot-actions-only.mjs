// Dependabot の PR のうち、アクションの参照の更新だけのものを見分ける。
//
//   node scripts/ci/dependabot-actions-only.mjs mode            # 環境変数から、PR の扱いを決める
//   node scripts/ci/dependabot-actions-only.mjs check < 差分    # 差分がアクションの参照の更新だけなら exit 0
//
// mode は、環境変数 ACTOR・PR_AUTHOR・OWNER・REPO・HEAD_REPO を読み、次のどれかを出す。
//   review       オーナー本人の操作で、同じリポジトリのブランチからの PR。Claude がレビューする
//   dependabot   Dependabot が作り、Dependabot の操作で動いた、同じリポジトリのブランチからの PR。差分を調べる
//   reject       それ以外 (オーナー以外の人、fork)。失敗にし、人が見てマージする
//
// check の差分は `gh pr diff` か `git diff` の出力 (unified diff)。次をすべて満たすときだけ通す。
//   - 変えたファイルは、どれも .github/ の下の既存の YAML (.yml・.yaml)。追加・削除・名前やモードの変更はない
//   - 変えた行は、どれも `uses: <アクション>@<参照>` の行 (と、その行の末尾のコメント)
//   - 消した行と足した行が 1 対 1 に並び、インデントとアクションの名前が同じ。変わるのは @ の後ろとコメントだけ
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DEPENDABOT = 'dependabot[bot]';
const YAML_UNDER_GITHUB = /^\.github\/.+\.ya?ml$/;
// <インデントと `- `>uses: <引用符>?<名前>@<参照><引用符>? <# コメント>?
const USES = /^(\s*(?:-\s+)?uses:\s*)(["']?)([^\s"'@#]+)@([^\s"'#]+)\2(\s+#.*)?\s*$/;
// ファイルの中身以外を変える、diff --git の後の拡張ヘッダー
const FORBIDDEN_HEADER =
  /^(new file mode|deleted file mode|old mode|new mode|rename from|rename to|copy from|copy to|similarity index|dissimilarity index|Binary files|GIT binary patch)/;

/** PR の扱いを 'review' | 'dependabot' | 'reject' で返す。 */
export function authorMode({ actor, prAuthor, owner, repo, headRepo }) {
  if (headRepo !== repo) return 'reject';
  if (actor === owner) return 'review';
  if (actor === DEPENDABOT && prAuthor === DEPENDABOT) return 'dependabot';
  return 'reject';
}

/** 差分がアクションの参照の更新だけなら { ok: true }。違えば理由を message に入れる。 */
export function actionsOnly(diff) {
  const files = splitFiles(diff);
  if (files.length === 0) return fail('差分がありません。');
  for (const file of files) {
    const reason = checkFile(file);
    if (reason) return fail(`${file.path}: ${reason}`);
  }
  return { ok: true, message: `アクションの参照の更新だけです (${files.length} ファイル)。` };
}

function fail(message) {
  return { ok: false, message };
}

function splitFiles(diff) {
  const files = [];
  for (const line of diff.split('\n')) {
    const m = line.match(/^diff --git a\/(\S+) b\/(\S+)$/);
    if (m) {
      files.push({ path: m[2], oldPath: m[1], header: [], hunks: [] });
      continue;
    }
    const file = files.at(-1);
    if (!file) continue;
    if (line.startsWith('@@')) file.hunks.push([]);
    else if (file.hunks.length > 0) file.hunks.at(-1).push(line);
    else file.header.push(line);
  }
  return files;
}

function checkFile(file) {
  if (file.oldPath !== file.path) return '名前の変更があります。';
  if (!YAML_UNDER_GITHUB.test(file.path)) return '.github/ の下の YAML ではありません。';
  const header = file.header.find((l) => FORBIDDEN_HEADER.test(l));
  if (header) return `中身以外の変更があります (${header})。`;
  if (file.hunks.length === 0) return '中身の変更がありません。';

  for (const hunk of file.hunks) {
    // 続いた変更の行のまとまりごとに、消した行と足した行を 1 対 1 で比べる。
    let removed = [];
    let added = [];
    const flush = () => {
      if (removed.length !== added.length) return '行の数が変わっています。';
      for (let i = 0; i < removed.length; i++) {
        const reason = comparePair(removed[i], added[i]);
        if (reason) return reason;
      }
      removed = [];
      added = [];
      return null;
    };
    for (const line of hunk) {
      if (line.startsWith('-')) removed.push(line.slice(1));
      else if (line.startsWith('+')) added.push(line.slice(1));
      else if (line.startsWith('\\'))
        continue; // \ No newline at end of file
      else {
        const reason = flush();
        if (reason) return reason;
      }
    }
    const reason = flush();
    if (reason) return reason;
  }
  return null;
}

function comparePair(before, after) {
  const a = before.match(USES);
  const b = after.match(USES);
  if (!a) return `uses: 以外の行の変更があります (${before.trim()})。`;
  if (!b) return `uses: 以外の行の変更があります (${after.trim()})。`;
  if (a[1] !== b[1] || a[2] !== b[2]) return `uses: の行の形が変わっています (${after.trim()})。`;
  if (a[3] !== b[3]) return `別のアクションに変わっています (${a[3]} → ${b[3]})。`;
  return null;
}

function main() {
  const [command] = process.argv.slice(2);
  if (command === 'mode') {
    const { ACTOR, PR_AUTHOR, OWNER, REPO, HEAD_REPO } = process.env;
    console.log(
      authorMode({
        actor: ACTOR,
        prAuthor: PR_AUTHOR,
        owner: OWNER,
        repo: REPO,
        headRepo: HEAD_REPO,
      }),
    );
    return;
  }
  if (command === 'check') {
    const result = actionsOnly(readFileSync(0, 'utf8'));
    if (result.ok) {
      console.log(result.message);
    } else {
      console.error(`::error::${result.message}`);
      process.exit(1);
    }
    return;
  }
  console.error('::error::使い方: dependabot-actions-only.mjs mode | check < 差分');
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
