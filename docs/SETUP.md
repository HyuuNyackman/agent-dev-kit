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
    - HyuuNyackman/agent-dev-kit/skills/branch-protection # §5 のブランチ保護の適用
```

`.claude/skills/` は `apm install` で戻すものなので、`.gitignore` に入れる。
**Orca のワーカーの worktree でも `apm install` が要る。** §7 の setup のスクリプトで入れる。

## 2. AGENTS.md と PR テンプレート

- `templates/AGENTS.section.md` を `AGENTS.md` に貼り、`<...>` を埋める。manager スキルは、この表から値を読む。
  ワーカーのエージェントとモデルを役割ごとに変えるときは、表に `ワーカー: <役割>` の行を足す (書き方はテンプレートのコメント。書かない役割は manager スキルの既定値)。
- `templates/.github/pull_request_template.md` を `.github/` に置く (pr-rules の本文と同じ形)。

## 3. 権限の設定

`templates/.claude/settings.json` を `.claude/settings.json` に置く (既にあれば `deny` を足す)。
テンプレートは、どのプロジェクトにも当てはまるものだけを入れてある。デプロイや本番 DB への反映のコマンド (例: `supabase db push`、`wrangler deploy`、`eas submit`) は、プロジェクトに合わせて `deny` に足す。
これは補助でしかない。自動承認のモードでは効かない場合があり、`git push origin HEAD:develop` のような書き方も防げない。最終的な防御は §5 の GitHub の設定。

## 4. CI と自動マージ

- 再利用ワークフローを呼ぶ。自動マージは `.github/workflows/auto-merge.yml` から `agent-auto-merge.yml` を、レビューは CI の入口から `agent-claude-review.yml` を呼ぶ (書き方は各ファイルの先頭のコメント)。レビューには、Secrets の `CLAUDE_CODE_OAUTH_TOKEN` が要る。agent-dev-kit が public なら、どのリポジトリからも呼べる。private にしている場合は、呼べるのは同じ持ち主の private のリポジトリだけで、agent-dev-kit の Settings → Actions → General → Access で、持ち主のリポジトリからのアクセスを許す。
- 呼ぶときは、タグ (`@v1`) ではなく、完全なコミット SHA で固定する (例: `agent-auto-merge.yml@<SHA> # v1.x.y`)。タグは後から動かせるため。Dependabot (`package-ecosystem: github-actions`) で、SHA の更新の PR を作らせる。この PR は、`.github/` の下の YAML の `uses:` の行だけを変えるなら、`agent-claude-review.yml` が Claude を走らせずに成功にする。ほかのファイルや行も変える Dependabot の PR は失敗になるので、人が見てマージする。
- `apm.yml` の kit のスキルの版 (`#vX.Y.Z`) は Dependabot では上がらない。`agent-apm-bump.yml` を定期と手動で呼び、kit に新しいタグが出たら、版を上げて `apm install` した PR を作らせる。PR のブランチは `apm-bump/agent-dev-kit` で、既にあれば更新し、変更がなければ何もしない。`#main` などの版のない書き方は変えない。

  ```yaml
  # .github/workflows/apm-bump.yml
  name: APM Bump
  on:
    schedule:
      - cron: '0 0 * * 1' # 毎週月曜 09:00 (JST)
    workflow_dispatch:
  permissions:
    contents: write
    pull-requests: write
  jobs:
    apm-bump:
      uses: HyuuNyackman/agent-dev-kit/.github/workflows/agent-apm-bump.yml@<コミット SHA> # v1.x.y
      with:
        base-branch: develop # 省略すると既定のブランチ
        # apm-version: '0.38.0' # 省略すると apm.lock.yaml の apm_version に合わせる
      secrets:
        token: ${{ secrets.APM_BUMP_TOKEN }} # 省略すると GITHUB_TOKEN
  ```

  GITHUB_TOKEN で PR を作るなら、Settings → Actions → General の「Allow GitHub Actions to create and approve pull requests」を有効にする。ただし GITHUB_TOKEN で作った PR では CI が動かず、必須チェックが揃わない。CI を動かすなら、`contents` と `pull-requests` の書き込みを持つ fine-grained PAT か GitHub App の token を `APM_BUMP_TOKEN` に入れて渡す。PR のブランチ (`apm-bump/`) は `agent/` ではないので自動マージされず、人がマージする。
- 技術ごとの部品 (DB のマイグレーションやテスト、Cloudflare Workers へのデプロイなど) は `stacks/<技術>/README.md` を見て、使うものだけ入れる。
- 必須チェックにするもの: lint・型・テスト、(DB があれば) DB のテスト、AI のレビュー (`<呼ぶ側のジョブ名> / claude-review`)。
- リポジトリの設定で「Allow auto-merge」を有効にする (§5 のスキルが設定する)。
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
- `main`: 上に加えて、管理者にも必須チェックを強制する (`develop` では、管理者は迂回できる)。`develop → main` の PR は人がマージする。
- `agent/*`・`feature/*` は保護しない。
- リポジトリの設定で、自動マージを許可し、マージの後にブランチを消す。消したくないときは、設定ファイルで `"delete_branch_on_merge": false` にする (例: CI が後片付けを済ませてから、自分でブランチを消す)。
- 後片付けの後でブランチを消すには、アクションの `actions/delete-merged-branch` を、後片付けのステップの後に置く。後片付けに失敗すればこのステップまで進まず、ブランチが残るので気づける。消すのはマージした PR の head のブランチだけで、マージせずに閉じた PR、守るブランチ (入力の `protected-branches`、既定 `develop main`)、fork の PR のブランチは消さない。もう消えていれば成功にし、ほかのエラー (権限がないなど) で失敗する。呼ぶジョブには `contents: write` が要る。checkout は要らない。

  ```yaml
  # .github/workflows/cleanup.yml
  on:
    pull_request:
      types: [closed]
  jobs:
    cleanup:
      runs-on: ubuntu-latest
      permissions:
        contents: write
      steps:
        # - (Preview の削除などの後片付け)
        - uses: HyuuNyackman/agent-dev-kit/actions/delete-merged-branch@<コミット SHA> # v1.x.y
          with:
            protected-branches: develop main # 省略すると develop main
  ```

適用は、スキルの `branch-protection` で行う ([`skills/branch-protection/SKILL.md`](../skills/branch-protection/SKILL.md))。`apm.yml` に `HyuuNyackman/agent-dev-kit/skills/branch-protection` を足して `apm install` し、必須チェックの名前を `.github/branch-protection.json` (例: `templates/.github/branch-protection.json`) に書いて、リポジトリの管理者が手元で実行する。CI からは実行しない。

```sh
bash .claude/skills/branch-protection/scripts/apply.sh --dry-run .github/branch-protection.json  # 送る JSON を確かめる
bash .claude/skills/branch-protection/scripts/apply.sh .github/branch-protection.json
```

必須チェックを足す・名前を変えるときは、設定ファイルを直して、再実行する。何度実行しても同じ結果になる。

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
5. Linear をつなぐ: Orca の Settings › Integrations に Linear の API キーを入れる (または `orca linear connect`)。Manager の定期実行の precheck (`ops/manager-precheck`) は、これを使わない。ops の bot の道具と同じく、Linear の API キーを `~/.config/agent-dev-kit/linear-api-key` から、設定を bot のフォルダの `linear-janitor.json` から読む ([`ops/README.md`](../ops/README.md))。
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
