// ブランチ保護と、リポジトリの自動マージの設定を適用する。何度実行しても同じ結果になる。
// 入口は同じフォルダの apply.sh。使い方と運用は、同じスキルの SKILL.md。
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const USAGE = '使い方: apply.sh [--dry-run] [--repo <owner/repo>] <設定ファイル>';
const KEYS = ['required_checks', 'develop_branch', 'main_branch', 'delete_branch_on_merge'];

function usage(message) {
  if (message) console.error(`エラー: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

function die(message) {
  console.error(`エラー: ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const opts = { dryRun: false, repo: '', config: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--repo') {
      if (i + 1 >= argv.length) usage();
      opts.repo = argv[(i += 1)];
    } else if (arg.startsWith('--repo=')) opts.repo = arg.slice('--repo='.length);
    else if (arg === '-h' || arg === '--help') usage();
    else if (arg.startsWith('-')) usage(`知らないオプション: ${arg}`);
    else if (opts.config) usage();
    else opts.config = arg;
  }
  if (!opts.config) usage();
  return opts;
}

const nonEmptyString = (v) => typeof v === 'string' && v.length > 0;

// 設定の形の誤りを、すべて返す。
function validate(config) {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    return ['全体がオブジェクトでない'];
  }
  const errors = Object.keys(config)
    .filter((k) => !KEYS.includes(k))
    .map((k) => `知らないキー: ${k}`);
  const checks = config.required_checks;
  if (!Array.isArray(checks) || checks.length === 0) {
    errors.push('required_checks は、チェックの名前 (文字列) の空でない配列にする');
  } else if (!checks.every(nonEmptyString)) {
    errors.push('required_checks に、空でない文字列でない要素がある');
  } else if (new Set(checks).size !== checks.length) {
    errors.push('required_checks に、同じ名前が 2 回ある');
  }
  for (const k of ['develop_branch', 'main_branch']) {
    if (k in config && !nonEmptyString(config[k])) errors.push(`${k} は、空でない文字列にする`);
  }
  if ('delete_branch_on_merge' in config && typeof config.delete_branch_on_merge !== 'boolean') {
    errors.push('delete_branch_on_merge は、true か false にする');
  }
  if ((config.develop_branch ?? 'develop') === (config.main_branch ?? 'main')) {
    errors.push('develop_branch と main_branch が同じ');
  }
  return errors;
}

// develop: 必須チェックが通れば、マージできる。
//   - 承認は 0 人 (一人の運用で、自分の PR は承認できない)。
//   - 管理者は、必須チェックを迂回できる。必須チェックがどうしても通らない PR (例: ワークフローのファイルを
//     変えて、AI のレビューが走らない) を、管理者が確かめてマージするための逃げ道。
// main: 本番への反映の入口。管理者にも強制する。承認は 0 人 (リリースの PR を自分でマージするため)。
// 最後に、自動マージを許可し、マージの後にブランチを消す (delete_branch_on_merge が false なら消さない。
// 例: CI が後片付けを済ませてから、自分でブランチを消すとき)。
function requests(repo, config) {
  const protection = (enforceAdmins) => ({
    required_status_checks: { strict: false, contexts: config.required_checks },
    enforce_admins: enforceAdmins,
    required_pull_request_reviews: { required_approving_review_count: 0 },
    restrictions: null,
    allow_force_pushes: false,
    allow_deletions: false,
  });
  const develop = config.develop_branch ?? 'develop';
  const main = config.main_branch ?? 'main';
  const deleteBranch = config.delete_branch_on_merge ?? true;
  return [
    {
      method: 'PUT',
      path: `repos/${repo}/branches/${develop}/protection`,
      body: protection(false),
      done: `保護を適用した: ${develop} (管理者にも強制: false)`,
    },
    {
      method: 'PUT',
      path: `repos/${repo}/branches/${main}/protection`,
      body: protection(true),
      done: `保護を適用した: ${main} (管理者にも強制: true)`,
    },
    {
      method: 'PATCH',
      path: `repos/${repo}`,
      body: { allow_auto_merge: true, delete_branch_on_merge: deleteBranch },
      done: deleteBranch
        ? `自動マージを許可し、マージの後にブランチを消すようにした: ${repo}`
        : `自動マージを許可し、マージの後にブランチを消さないようにした: ${repo}`,
    },
  ];
}

function gh(args, input) {
  return spawnSync('gh', args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'inherit'],
  });
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  // 設定ファイルを読んで確かめる。ここで止まるときは、GitHub に何も問い合わせない。
  let isFile = false;
  try {
    isFile = statSync(opts.config).isFile();
  } catch {
    // ない
  }
  if (!isFile) die(`設定ファイルがない: ${opts.config}`);
  let config;
  try {
    config = JSON.parse(readFileSync(opts.config, 'utf8'));
  } catch {
    die(`設定ファイルが JSON として読めない: ${opts.config}`);
  }
  const errors = validate(config);
  if (errors.length > 0) {
    console.error(`エラー: 設定ファイルの形が違う: ${opts.config}`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  let repo = opts.repo;
  if (!repo) {
    const r = gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']);
    repo = r.status === 0 ? r.stdout.trim() : '';
    if (!repo) die('リポジトリを決められない。--repo で渡す');
  }

  for (const { method, path, body, done } of requests(repo, config)) {
    // --dry-run では、送らずに、1 行に 1 つの要求を {method, path, body} の JSON で出す。
    if (opts.dryRun) {
      console.log(JSON.stringify({ method, path, body }));
      continue;
    }
    const r = gh(['api', '-X', method, path, '--input', '-'], `${JSON.stringify(body)}\n`);
    if (r.error) die(`gh を実行できない: ${r.error.message}`);
    if (r.status !== 0) die(`gh api が失敗した: ${method} ${path}`);
    console.log(done);
  }
}

main();
