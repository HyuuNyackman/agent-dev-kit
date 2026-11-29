#!/usr/bin/env bash
# ブランチ保護と、リポジトリの自動マージの設定を適用する。何度実行しても同じ結果になる。
#
#   apply.sh [--dry-run] [--repo <owner/repo>] <設定ファイル>
#
# リポジトリの管理者権限がある gh でログインして、人が手元で実行する (CI からは実行しない)。
# 設定ファイルの形と運用は、同じスキルの SKILL.md。
#
#   --dry-run  GitHub に何も送らず、gh api に渡す JSON を出す (1 行に 1 つの要求)。
#   --repo     対象のリポジトリ。省くと、今のディレクトリのリポジトリ (gh repo view) にする。
#
# 必要なもの: gh、jq。
set -euo pipefail

usage() {
  echo "使い方: $0 [--dry-run] [--repo <owner/repo>] <設定ファイル>" >&2
  exit 2
}

die() {
  echo "エラー: $*" >&2
  exit 1
}

dry_run=false
repo=""
config=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=true ;;
    --repo)
      [ $# -ge 2 ] || usage
      repo="$2"
      shift
      ;;
    --repo=*) repo="${1#--repo=}" ;;
    -h | --help) usage ;;
    -*) echo "エラー: 知らないオプション: $1" >&2; usage ;;
    *)
      [ -z "$config" ] || usage
      config="$1"
      ;;
  esac
  shift
done
[ -n "$config" ] || usage

command -v jq >/dev/null 2>&1 || die "jq が要る (https://jqlang.org/)"

# 設定ファイルを読んで確かめる。ここで止まるときは、GitHub に何も問い合わせない。
[ -f "$config" ] || die "設定ファイルがない: $config"
jq -e . "$config" >/dev/null 2>&1 || die "設定ファイルが JSON として読めない: $config"

errors="$(jq -r '
  def nonempty_string: type == "string" and length > 0;
  if type != "object" then
    "全体がオブジェクトでない"
  else
    ((keys - ["required_checks", "develop_branch", "main_branch"])[]
      | "知らないキー: \(.)"),
    (if (.required_checks | type) != "array" or (.required_checks | length) == 0 then
       "required_checks は、チェックの名前 (文字列) の空でない配列にする"
     elif (.required_checks | all(nonempty_string) | not) then
       "required_checks に、空でない文字列でない要素がある"
     elif (.required_checks | length) != (.required_checks | unique | length) then
       "required_checks に、同じ名前が 2 回ある"
     else empty end),
    (("develop_branch", "main_branch") as $k
      | select(has($k) and (.[$k] | nonempty_string | not))
      | "\($k) は、空でない文字列にする"),
    (if (.develop_branch // "develop") == (.main_branch // "main") then
       "develop_branch と main_branch が同じ"
     else empty end)
  end
' "$config")"
if [ -n "$errors" ]; then
  echo "エラー: 設定ファイルの形が違う: $config" >&2
  printf '%s\n' "$errors" | sed 's/^/  - /' >&2
  exit 1
fi

develop_branch="$(jq -r '.develop_branch // "develop"' "$config")"
main_branch="$(jq -r '.main_branch // "main"' "$config")"

if [ -z "$repo" ]; then
  repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || die "リポジトリを決められない。--repo で渡す"
fi

# develop: 必須チェックが通れば、マージできる。
#   - 承認は 0 人 (一人の運用で、自分の PR は承認できない)。
#   - 管理者は、必須チェックを迂回できる。必須チェックがどうしても通らない PR (例: ワークフローのファイルを
#     変えて、AI のレビューが走らない) を、管理者が確かめてマージするための逃げ道。
# main: 本番への反映の入口。管理者にも強制する。承認は 0 人 (リリースの PR を自分でマージするため)。
protection() {
  local enforce_admins="$1"
  jq -n --argjson enforce_admins "$enforce_admins" --slurpfile config "$config" '{
    required_status_checks: { strict: false, contexts: $config[0].required_checks },
    enforce_admins: $enforce_admins,
    required_pull_request_reviews: { required_approving_review_count: 0 },
    restrictions: null,
    allow_force_pushes: false,
    allow_deletions: false
  }'
}

# 自動マージを許可し、マージの後にブランチを消す。
repo_settings() {
  jq -n '{ allow_auto_merge: true, delete_branch_on_merge: true }'
}

# gh api に JSON を渡す。--dry-run では、送らずに、1 行に 1 つの要求を {method, path, body} の JSON で出す。
send() {
  local method="$1" path="$2" body="$3"
  if [ "$dry_run" = true ]; then
    jq -cn --arg method "$method" --arg path "$path" --argjson body "$body" \
      '{ method: $method, path: $path, body: $body }'
  else
    printf '%s\n' "$body" | gh api -X "$method" "$path" --input - >/dev/null
  fi
}

send PUT "repos/$repo/branches/$develop_branch/protection" "$(protection false)"
[ "$dry_run" = true ] || echo "保護を適用した: $develop_branch (管理者にも強制: false)"
send PUT "repos/$repo/branches/$main_branch/protection" "$(protection true)"
[ "$dry_run" = true ] || echo "保護を適用した: $main_branch (管理者にも強制: true)"
send PATCH "repos/$repo" "$(repo_settings)"
[ "$dry_run" = true ] || echo "自動マージを許可し、マージの後にブランチを消すようにした: $repo"
