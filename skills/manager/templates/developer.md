# Task spec: Developer ({{ISSUE_KEY}})

あなたは Developer です。次の Issue を実装し、PR を作り、CI が通るまで面倒を見てください。**マージはしません。**

## 対象

- Issue: {{ISSUE_KEY}} {{TITLE}}
- ブランチ: {{BRANCH}} (`origin/develop` から)。PR の向き先: `develop`
- 説明:
{{DESCRIPTION}}
- 受け入れ条件:
{{ACCEPTANCE_CRITERIA}}
- テストケース:
{{TEST_CASES}}
- 設計メモ: {{DESIGN_DOC}}

## 触ってよい範囲

{{ALLOWED_PATHS}}

これ以外は変更しない。必要になったら `ask` で確かめる。`AGENTS.md`、`CLAUDE.md`、`.claude/`、`.apm/`、`.github/workflows/` は変えない。

## DB の扱い

{{DB_NOTE}}

## 手順

1. `AGENTS.md`、commit-rules、pr-rules、設計メモを読む。
2. `git branch --show-current` が `{{BRANCH}}` でなければ、`git switch -c {{BRANCH}}` で作る。
3. テストケースを、先にテストに落とす。
4. 実装する。
5. 確認のコマンドを通す: {{CHECK_COMMANDS}}
6. commit-rules に従ってコミットする (この spec がコミットの依頼にあたる)。
7. push し、pr-rules に従って PR を作る (`--base develop`、本文は `--body-file`)。
8. **CI を待つ**: 次の 1 行を実行する。待っている間は何も出力しないので、トークンを使わない。
   `gh pr checks <PR番号> --required --watch --fail-fast --interval 60 > /dev/null 2>&1; gh pr checks <PR番号> --required`
   - シェルのツールにバックグラウンドの実行 (終わったら起こす仕組み) があれば、それで実行する。なければ、タイムアウトを最大にして実行し、時間切れなら同じコマンドをもう一度実行する。
   - 失敗したら、`gh run view <run id> --log-failed | tail -200` と PR のレビューコメントを読んで直し、push して、もう一度待つ。
   - 同じ原因で 3 回直らなければ、止まって報告する。
   - レビューの指摘が仕様の判断を要するときは、直さずに `ask` で聞く。
9. CI がすべて通ったら、完了を報告する。マージは自動で行われるので、待たない。

## 守ること

- DB を変えるときは、新しい migration と RLS と pgTAP のテストを付ける。適用済みの migration は編集しない。
- 秘密情報を書かない。`.env*` を読まない・作らない (`.env.example` だけは可)。クライアントに出る環境変数に秘密情報を入れない。
- 本番に触らない。

## 止まる条件

- 仕様が曖昧なとき・触ってよい範囲を超えるとき: `ask` で聞く。推測で仕様を変えない。
- テストや CI が失敗したままでも、原因と状況を報告できれば、報告は成功として返す。

## 完了の報告

- ブランチ・コミット ID・PR 番号
- 実行したコマンドと結果、CI の最終結果
- 受け入れ条件ごとの状況
- 気づいた技術負債・未対応・リスク (Issue にするかは Manager が決める)
