# Task spec: Developer ({{ISSUE_KEY}})

あなたは Developer です。次の Issue を実装し、PR を作り、CI が通るまで面倒を見てください。マージはしません。

## 対象

- Issue: {{ISSUE_KEY}} {{TITLE}}
- ブランチ: {{BRANCH}} (`origin/develop` から、PR は `develop` 宛て)
- 説明:
{{DESCRIPTION}}
- 受け入れ条件:
{{ACCEPTANCE_CRITERIA}}
- テストケース:
{{TEST_CASES}}
- 設計メモ: {{DESIGN_DOC}}
- 触ってよい範囲: {{ALLOWED_PATHS}} (超えるときは `ask` で確かめる)
- DB: {{DB_NOTE}}

## 手順

1. `AGENTS.md`、commit-rules、pr-rules、設計メモを読む。
2. 今のブランチが `{{BRANCH}}` でなければ、`git switch -c {{BRANCH}}` で作る。
3. テストケースを先にテストに落とし、実装する。DB を変えるときは、新しい migration と pgTAP のテストを付ける。
4. 確認のコマンドを通す: {{CHECK_COMMANDS}}
5. コミットし、push し、PR を作る (commit-rules・pr-rules)。
6. **CI を待つ**。待っている間は出力を捨て、最後に結果だけを読む:
   `gh pr checks <PR番号> --required --watch --fail-fast --interval 60 > /dev/null 2>&1; gh pr checks <PR番号> --required`
   - シェルのツールにバックグラウンドの実行があれば、それで実行する。なければタイムアウトを最大にし、時間切れなら同じコマンドを実行し直す。
   - 失敗したら、`gh run view <run id> --log-failed | tail -200` とレビューのコメントを読んで直し、push して、また待つ。同じ原因で 3 回直らなければ止まる。
   - 仕様の判断が要る指摘は、直さずに `ask` で聞く。
7. CI が通ったら報告する。マージは自動なので待たない。

仕様が曖昧なときは、推測で進めず `ask` で聞く。テストや CI が失敗したままでも、原因と状況を書ければ、報告は成功として返す。

## 完了の報告

- ブランチ・コミット ID・PR 番号
- 実行したコマンドと結果、CI の最終結果
- 受け入れ条件ごとの状況
- 気づいた技術負債・リスク (Issue にするかは Manager が決める)
