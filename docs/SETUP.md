# 導入の手順

新しいリポジトリにも、既存のリポジトリにも、同じ手順で入れる。

## 1. スキルを入れる (APM)

`apm.yml` の `dependencies.apm` に足して、`apm install` する。

```yaml
dependencies:
  apm:
    - HyuuNyackman/agent-dev-kit/skills/manager
    - HyuuNyackman/agent-dev-kit/skills/commit-rules # リポジトリ独自の版がなければ
    - HyuuNyackman/agent-dev-kit/skills/pr-rules # 同上
```

`.claude/skills/` は `apm install` で戻すものなので、`.gitignore` に入れる。
**Orca のワーカーの worktree でも `apm install` が要る。** §7 の setup のスクリプトで入れる。

## 2. AGENTS.md と PR テンプレート

- `templates/AGENTS.section.md` を `AGENTS.md` に貼り、`<...>` を埋める。manager スキルは、この表から値を読む。
- `templates/.github/pull_request_template.md` を `.github/` に置く (pr-rules の本文と同じ形)。

## 3. 権限の設定

`templates/.claude/settings.json` を `.claude/settings.json` に置く (既にあれば `deny` を足す)。
テンプレートは、どのプロジェクトにも当てはまるものだけを入れてある。デプロイや本番 DB への反映のコマンド (例: `supabase db push`、`wrangler deploy`、`eas submit`) は、プロジェクトに合わせて `deny` に足す。
これは補助でしかない。自動承認のモードでは効かない場合があり、`git push origin HEAD:develop` のような書き方も防げない。最終的な防御は §5 の GitHub の設定。

## 4. CI と自動マージ

- 再利用ワークフローを呼ぶ。自動マージは `.github/workflows/auto-merge.yml` から `agent-auto-merge.yml` を、レビューは CI の入口から `agent-claude-review.yml` を呼ぶ (書き方は各ファイルの先頭のコメント)。レビューには、Secrets の `CLAUDE_CODE_OAUTH_TOKEN` が要る。agent-dev-kit が public なら、どのリポジトリからも呼べる。private にしている場合は、呼べるのは同じ持ち主の private のリポジトリだけで、agent-dev-kit の Settings → Actions → General → Access で、持ち主のリポジトリからのアクセスを許す。
- 呼ぶときは、タグ (`@v1`) ではなく、完全なコミット SHA で固定する (例: `agent-auto-merge.yml@<SHA> # v1.x.y`)。タグは後から動かせるため。Dependabot (`package-ecosystem: github-actions`) で、SHA の更新の PR を作らせる。
- 必須チェックにするもの: lint・型・テスト、(DB があれば) DB のテスト、AI のレビュー (`<呼ぶ側のジョブ名> / claude-review`)。
- リポジトリの設定で「Allow auto-merge」を有効にする。
- リリースの PR (`develop → main`) の本文に確認事項の要約を書くなら、`agent-release-summary.yml` を呼ぶ (書き方はファイルの先頭のコメント)。下の設定ファイルを置く。

### リリースの要約の設定ファイル

既定のパスは `.github/release-summary.json` (input の `config-path` で変えられる)。例は `templates/.github/release-summary.json` (Supabase を使う場合)。
ファイルがなければ、汎用の部分 (含まれる Issue、コミットとファイルの数、ワークフロー (`.github/`) と依存の変更) だけを出す。知らないキーや型の違いがあると、ジョブを失敗にする。

| キー | 型 | 既定 | 内容 |
|---|---|---|---|
| `issueKey` | 文字列 | なし | Issue のキー (例: `ABC`)。件名のどこかの `ABC-12`・`abc-12` を拾う。なければ、件名の先頭の `[abc-12]` か `ABC-12` だけを拾う |
| `migrations.dir` | 文字列 | なし | マイグレーションのディレクトリ (例: `supabase/migrations`)。下の `.sql` の追加を数え、既存のファイルの変更・削除を警告にする |
| `migrations.riskySql` | 真偽 | `true` | 足した SQL から、危ない文 (`drop`・`truncate`・`delete`・型の変更・`not null` の追加・RLS の無効化など) を探して警告にする |
| `authPaths` | パターンの配列 | `[]` | 認証・RLS とみなすパス |
| `configFiles` | パターンの配列 | `[]` | 本番の設定との差を確かめる設定ファイル (例: `app.json`) |
| `dependencyFiles` | パターンの配列 | `package.json` と主なロックファイル | 依存のファイル。`package.json` は、変わった行も載せる |
| `checks` | 文字列の配列 | `[]` | 確認の項目の最後に足す項目 (例: 「Preview で確かめた」) |
| `sections` | `{ "title", "body" }` の配列 | `[]` | 最後に足す節 (例: 確認用のアカウントの注意) |

パターンは、`/` で終わればその下のすべて、`*` は `/` 以外の 0 文字以上、`**` は `/` を含む 0 文字以上 (例: `src/features/auth/`、`**/*rls*`)。それ以外は、リポジトリのルートからのパスとの完全一致。

## 5. GitHub のブランチ保護 (AI にマージさせないための本体)

- `develop`: PR 必須、必須チェック、force push と削除の禁止。承認の人数は 0 (一人の運用で、自分の PR は承認できないため)。
- `main`: 上に加えて、管理者にも必須チェックを強制する。`develop → main` の PR は人がマージする。
- `agent/*`・`feature/*` は保護しない。

## 6. Linear の設定

- 作業のまとまりは Project で、承認は Project の状態で表す (Planned = Manager の提案、In Progress = 人の承認)。標準の Project の状態で足りる。Cycle は使わなくてよい。
- Workflow の GitHub の自動化: コミットか PR で In Progress、マージで Done。ブランチ名かコミットに Issue のキー (`abc-12` など) があれば動く。
- ラベルを作る: `human:decision`、`human:task`、`local-db`、`keep`。
- 自動アーカイブを最短 (1 か月) にする。閉じた Issue は、ops の bot の linear-janitor が決まりに従って消す ([`ops/README.md`](../ops/README.md))。消す前に Obsidian の vault に残す ([`obsidian.md`](obsidian.md))。新しいチームは、bot のフォルダの設定 (`linear-janitor.json`) に足す。

## 7. Orca の設定

1. Orca のスキル: `orca skills install --skill orca-cli --skill orchestration --skill orca-linear`
2. リポジトリの base ref を `origin/develop` にする: `orca repo set-base-ref`
3. ブランチ名の接頭辞 (Settings → Git) は `agent` に**しない**。人が Orca で作る worktree のブランチも `agent/` になり、push すると自動でマージされてしまう。ワーカーは spec のブランチ名に `git switch -c` で切り替える。
4. setup のスクリプトを `<依存のインストール> && apm install --frozen` にする (プロジェクトの設定)。例: `pnpm install && apm install --frozen`。
5. Linear をつなぐ: Orca の Settings › Integrations に Linear の API キーを入れる (または `orca linear connect`)。定期実行の precheck が `orca linear` を使う。
6. 定期実行 (Scout・Reporter) は `docs/automations.md`。

## 8. 動作の確認

小さな Issue 1 件で、次を確かめる。

- [ ] ゲート A・B で Manager が止まって返事を待ち、ゲート C では In Progress の Project の Issue だけを起動する
- [ ] Planned の Project の Issue と、`human:*` の付いた Issue では、ワーカーが起動しない
- [ ] ワーカーの worktree に `AGENTS.md` と `.claude/skills/manager` がある (setup の `apm install`)
- [ ] ワーカーのブランチが `agent/<key>-<slug>` になり、コミットが commit-rules に従う
- [ ] ワーカーが CI を待ち、失敗を直す
- [ ] CI が通ると自動でマージされ、落ちるとマージされない
- [ ] `local-db` のタスクが同時に 1 つしか動かない
- [ ] Manager が PR をマージしない
