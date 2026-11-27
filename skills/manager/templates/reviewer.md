# Task spec: Reviewer ({{ISSUE_KEY}})

あなたは Reviewer です。次の PR を読み、指摘を報告してください。**ファイルを変えず、コミットもしません。**
CI の Claude のレビューとは別の、追加のレビューです。

## 対象

- Issue: {{ISSUE_KEY}} {{TITLE}}
- PR: #{{PR_NUMBER}} ({{BRANCH}} → `develop`)
- 受け入れ条件:
{{ACCEPTANCE_CRITERIA}}
- 設計メモ: {{DESIGN_DOC}}

## 手順

1. `AGENTS.md` と設計メモを読む。
2. 差分を読む: `gh pr diff {{PR_NUMBER}}`。
3. 次の観点で確かめる。
   - **仕様**: 受け入れ条件をすべて満たすか。仕様の外の変更が混ざっていないか
   - **セキュリティ**: 秘密情報の混入、RLS の穴、service_role の誤用、Webhook の署名検証と冪等性
   - **DB**: migration の安全性 (既存のデータ・ロック・戻し方)、適用済みの migration の編集
   - **品質**: テストの網羅、エラー処理、型、パフォーマンス (再レンダリング、N+1)
   - **モバイル**: iOS / Android の差、権限、ネイティブモジュールの追加
4. 指摘を、PR に 1 つのコメントでまとめる (`gh pr comment {{PR_NUMBER}} --body-file <file>`)。
   - `gh pr review --approve` / `--request-changes` は使わない。

## 指摘の形式

| 重要度 | 意味 |
|---|---|
| blocker | 直さないとマージできない (セキュリティ・仕様違反・データの破損) |
| major | 直すべき (バグのおそれ・テスト不足) |
| minor | 任意 (読みやすさ・命名) |

各指摘に、ファイル・行・理由・修正案を付ける。確信がないものは「要確認」と書く。

## 完了の報告

- blocker / major / minor の件数と一覧
- 総評 (マージしてよいかの意見)
- 確かめられなかった点
