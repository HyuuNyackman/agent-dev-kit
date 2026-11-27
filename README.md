# agent-dev-kit

Orca の Manager とワーカーで、企画からテスト・統合までを進めるための道具一式。
AI が実装し、人が承認する。`develop` へは必須チェックが通ると自動でマージし、`develop → main` は人が見る。

## 中身

| パス | 内容 | 配り方 |
|---|---|---|
| `skills/manager/` | Manager の手順 (`/manager`) と、ワーカーの指示書 (`templates/`) | APM |
| `skills/commit-rules/`、`skills/pr-rules/` | コミット・ブランチ・PR の規約 (`agent/<key>-<slug>`) | APM |
| `.github/workflows/agent-auto-merge.yml` | エージェントの PR に自動マージを設定する再利用ワークフロー | `uses: ...@v1` |
| `templates/AGENTS.section.md` | `AGENTS.md` に貼る運用の節 | コピー |
| `templates/.claude/settings.json` | 危険なコマンドの deny | コピー |
| `docs/SETUP.md` | 導入の手順 | — |
| `docs/automations.md` | Scout・Reporter の定期実行 | — |

## 流れ

```text
原案 → 要件整理 →【A: 要件の承認】→ 設計 →【B: 設計の承認 (重要なときだけ)】
→ タスク分解 (受け入れ条件・テストケース) →【C: 計画の承認】
→ 実装 + 単体テスト → PR → CI (検査・Claude のレビュー) → 自動マージ (develop)
→ (リスクの高いものだけ) 追加のレビュー・テスト
→ 人が develop → main をマージ (リリース)
```

## 役割

| 役割 | 担い手 | 仕事 | 人の承認 |
|---|---|---|---|
| Manager | Orca のチャット (慣れたら bot) | 要件整理、タスク分解、ワーカーの起動、Linear の更新、ブロッカーへの対応、人への相談 | A・C |
| 設計担当 | ワーカー (書くのは設計メモと ADR だけ) | 技術選定、データ設計、API、リスク | B |
| Developer | ワーカー | テストケースからテスト、実装、PR、CI を待って直す | — |
| Reviewer | CI の Claude (必須) + ワーカー (任意、別のエージェント) | 仕様・セキュリティ・保守性の指摘 | — |
| Tester | ワーカー (任意) | 独立の立場でテストを足す、不具合の報告 | — |
| Scout | 定期実行 | 止まった Issue、CI の失敗の取りこぼしを報告 | — |
| Reporter | 定期実行 (週次) | 進捗・残課題・次の計画の案 | 次の計画 |
| 統合・マージ | GitHub (自動マージ) + 人 | `develop` へは自動、`main` へは人 | リリース |

## 版

タグ (`v1`、`v1.1.0` …) を打つ。各リポジトリは `apm.yml` と `uses:` の版を上げて取り込む。
