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
# 必要なもの: gh、node。中身 (JSON の読み取りと組み立て) は同じフォルダの apply.mjs。
set -euo pipefail

command -v node >/dev/null 2>&1 || { echo "エラー: node が要る" >&2; exit 1; }
exec node "$(dirname "${BASH_SOURCE[0]}")/apply.mjs" "$@"
