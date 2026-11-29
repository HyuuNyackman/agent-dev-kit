# agent-dev-kit

Orca の Manager とワーカーで、企画からテスト・統合までを進めるための道具一式。
AI が実装し、人が承認する。`develop` へは必須チェックが通ると自動でマージし、`develop → main` は人が見る。

## 中身

| パス | 内容 | 配り方 |
|---|---|---|
| `skills/manager/` | Manager の手順 (`/manager`)、役割ごとのエージェントとモデルの既定値、ワーカーの指示書 (`templates/`)、Project の説明のテンプレート (`templates/project.md`) | APM |
| `skills/commit-rules/`、`skills/pr-rules/` | コミット・ブランチ・PR の規約 (`agent/<key>-<slug>`) | APM |
| `skills/branch-protection/` | `develop`・`main` のブランチ保護と自動マージの設定を適用するスクリプト (`scripts/apply.sh`)。管理者が手元で実行する。必須チェックは利用側の `.github/branch-protection.json` から読む | APM |
| `.github/workflows/agent-auto-merge.yml` | エージェントの PR に自動マージを設定する再利用ワークフロー | `uses: ...@<SHA>` |
| `.github/workflows/agent-claude-review.yml` | Claude で PR をレビューし、結果を必須チェックにする再利用ワークフロー (手順は `skills/ci-code-review/`、判定は `scripts/ci/review-state.mjs`)。Dependabot の PR は、アクションの参照 (`uses:`) の更新だけなら、レビューせずに成功にする (`scripts/ci/dependabot-actions-only.mjs`) | `uses: ...@<SHA>` |
| `.github/workflows/agent-apm-bump.yml` | kit の新しいタグに合わせて、`apm.yml` のスキルの版を上げ、`apm.lock.yaml` を更新する PR を作る再利用ワークフロー (Dependabot の APM 版。書き換えは `scripts/ci/apm-bump.mjs`) | `uses: ...@<SHA>` |
| `.github/workflows/agent-release-summary.yml` | リリースの PR (`develop → main`) の本文に、確認事項の要約 (含まれる Issue、マイグレーション、認証・依存・CI の変更) を書く再利用ワークフロー (要約は `scripts/ci/release-summary.mjs`、設定の例は `templates/.github/release-summary.json`) | `uses: ...@<SHA>` |
| `stacks/supabase/` | Supabase を使うリポジトリの部品: マイグレーション (`stack-supabase-migrate.yml`)・DB テスト (`stack-supabase-db-test.yml`) の再利用ワークフローと、ローカルの起動のアクション (`actions/start-local/`)。使い方は [`stacks/supabase/README.md`](stacks/supabase/README.md) | `uses: ...@<SHA>` |
| `stacks/cloudflare-workers/` | 静的な SPA を Cloudflare Workers に出す技術ごとの部品。再利用ワークフローの `.github/workflows/stack-cloudflare-workers.yml` で、PR の Preview の公開と削除 (マージした PR のブランチも `actions/delete-merged-branch` で消す)、本番のブランチからのデプロイをする (判定は `scripts/ci/cloudflare-workers.mjs`)。前提と呼び出し側の例は [`stacks/cloudflare-workers/README.md`](stacks/cloudflare-workers/README.md) | `uses: ...@<SHA>` |
| `actions/changed/` | 指定したパスに変更があるかを返すアクション (変更がないときに重いジョブを飛ばす) | `uses: ...@<SHA>` |
| `actions/delete-merged-branch/` | マージした PR の head のブランチを消すアクション。後片付けの後に置き、`delete_branch_on_merge: false` と組にする (判定は `scripts/ci/delete-merged-branch.mjs`、呼ぶジョブに `contents: write` が要る) | `uses: ...@<SHA>` |
| `templates/AGENTS.section.md` | `AGENTS.md` に貼る運用の節 | コピー |
| `templates/.github/branch-protection.json` | ブランチ保護の必須チェックの設定の例 | コピー |
| `templates/.claude/settings.json` | 危険なコマンドの deny | コピー |
| `ops/` | ワークスペースに 1 つ置く Orca の ops の bot と、その道具 (linear-janitor: 閉じた Issue を Obsidian に残して消す。Issue の数を数える。manager-precheck: Manager を定期で起こすかを決める) | — |
| `docs/SETUP.md` | 導入の手順 | — |
| `docs/automations.md` | Manager の起動・Scout・Reporter の定期実行 | — |
| `docs/obsidian.md` | 消した Issue と調査メモを残す Obsidian の vault (git で同期) | — |

## 流れ

```text
原案 → 要件整理 →【A: 要件の承認】→ (必要なときだけ) 調査 → 設計 →【B: 設計の承認 (重要なときだけ)】
→ Project を作り (Planned)、タスク分解 (受け入れ条件・テストケース)
→【C: 人が Project を In Progress にする = 計画の承認】
→ 実装 + 単体テスト → PR → CI (検査・Claude のレビュー) → 自動マージ (develop)
→ (リスクの高いものだけ) 追加のレビュー・テスト
→ Project の Issue がすべて Done: 報告 →【人が develop → main をマージ (リリース)】
```

人が見るのは、Project の始め (計画) と終わり (リリース) の 2 回。承認の後に Manager が足した Issue には `human:decision` が付き、人が外すまで動かない。Issue の状態は Linear の GitHub 連携が動かす。

## 役割

| 役割 | 担い手 | 仕事 | 人の承認 |
|---|---|---|---|
| Manager | Orca のチャット (慣れたら bot) | 要件整理、タスク分解、ワーカーの起動、ブロッカーへの対応、人への相談 | A・C |
| 調査担当 | ワーカー (任意、読むだけ) | 外部サービスの仕様・ライブラリの選定などを出典つきで調べ、Obsidian の vault にメモを残す | — |
| 設計担当 | ワーカー (書くのは設計メモと ADR だけ) | 技術選定、データ設計、API、リスク | B |
| Developer | ワーカー | テストケースからテスト、実装、PR、CI を待って直す | — |
| Reviewer | CI の Claude (必須) + ワーカー (任意) | 仕様・セキュリティ・保守性の指摘 | — |
| Tester | ワーカー (任意) | 独立の立場でテストを足す、不具合の報告 | — |
| Scout | 定期実行 | 止まった Issue、CI の失敗の取りこぼしを報告 | — |
| Reporter | 定期実行 (週次) | 進捗・残課題・次の Project の案 | 次の計画 |
| 統合・マージ | GitHub (自動マージ) + 人 | `develop` へは自動、`main` へは人 | リリース |

## 版

タグ (`v1`、`v1.1.0` …) を打つ。各リポジトリは `apm.yml` と `uses:` の版を上げて取り込む。
