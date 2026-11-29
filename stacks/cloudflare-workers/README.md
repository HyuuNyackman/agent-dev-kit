# Cloudflare Workers (静的な SPA)

静的な SPA を Cloudflare Workers の静的アセットとして出す部品。Cloudflare Workers を使うリポジトリだけが入れる。
本体は再利用ワークフローの [`.github/workflows/stack-cloudflare-workers.yml`](../../.github/workflows/stack-cloudflare-workers.yml)。

| ジョブ | いつ | すること |
|---|---|---|
| `preview` | PR の作成・更新 (base が `base-branches` のどれか) | ビルドして `wrangler preview --name <接頭辞><PR の番号>` で公開し、URL を PR にコメントする。公開の直前に PR がまだ開いているかを確かめ、閉じていれば公開しない |
| `cleanup` | PR を閉じたとき (同上) | Preview を消す。一時的な失敗に備えて 3 回まで試し、Preview がない (`code: 10025`) なら成功にする。マージした PR なら、そのあと kit の [`actions/delete-merged-branch`](../../actions/delete-merged-branch/action.yml) で head のブランチを消す |
| `deploy` | 本番のブランチ (`production-branch`) への push と、そのブランチでの手動の実行 | ビルドして `wrangler deploy` で本番に出す |

- fork からの PR には Secrets が渡らないので、`preview` と `cleanup` の対象にしない。
- 同じ PR の `preview` と `cleanup` は、同じ concurrency のグループで順に動く (後から作った Preview が残らないように)。
- 判定 (Preview の URL の取り出し、`code: 10025` の判定、ビルドの環境変数の検査) は [`scripts/ci/cloudflare-workers.mjs`](../../scripts/ci/cloudflare-workers.mjs)。スクリプトとブランチの削除のアクションは、呼ばれたワークフローと同じコミット (`job.workflow_repository`・`job.workflow_sha`) から取る。

## 前提

### wrangler の設定

- `wrangler` を依存 (devDependencies) に入れ、`wrangler-command` (既定 `pnpm exec wrangler`) で呼べるようにする。`wrangler preview` が使える版にする。
- リポジトリのルートに wrangler の設定 (`wrangler.jsonc` など) を置く。静的アセットだけなら、例えば次のとおり。

  ```jsonc
  {
    "name": "my-project",
    "compatibility_date": "2026-11-01",
    "assets": {
      "directory": "./dist", // build-command の出力先
      "not_found_handling": "single-page-application",
    },
    // PR ごとの Preview を使うため。本番の設定は引き継がれないが、静的アセットだけなら空でよい。
    "previews": {},
  }
  ```

- Node.js の版を `node-version-file` (既定 `.node-version`) に書く。pnpm を使うなら、`package.json` の `packageManager` で版を決める (pnpm/action-setup が読む)。

### Cloudflare の Secrets

リポジトリの Secrets に入れ、呼ぶ側で `secrets:` に明示して渡す (`secrets: inherit` は使わない。渡すものを呼ぶ側で見えるようにするため)。

| 受ける名前 | 中身 |
|---|---|
| `cloudflare_api_token` | Cloudflare の API トークン。権限は、対象のアカウントの「Workers Scripts: Edit」 |
| `cloudflare_account_id` | Cloudflare のアカウント ID |

### GitHub の権限

呼ぶジョブに次を与える (再利用ワークフローのジョブは、呼ぶジョブの権限より広くできない)。

- `contents: write`: `cleanup` が、マージした PR のブランチを消すため。
- `pull-requests: write`: `preview` が、URL をコメントするため。

マージした PR のブランチを `cleanup` で消すので、リポジトリの「マージ後にブランチを自動で消す」は切る (`.github/branch-protection.json` で `"delete_branch_on_merge": false`。docs/SETUP.md の 5)。先に消えていても、`cleanup` は成功にする。

## 呼び出し側の例

```yaml
# .github/workflows/ci.yml
name: CI
on:
  push:
    branches: [main, develop]
  pull_request:
    # closed: Preview の削除のため
    types: [opened, synchronize, reopened, ready_for_review, closed]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    if: github.event_name != 'pull_request' || github.event.action != 'closed'
    uses: ./.github/workflows/_check.yml

  # PR を閉じたときは check がスキップされるが、Preview の削除は行う。check が失敗したときだけ止める。
  cloudflare:
    needs: check
    if: ${{ !cancelled() && !failure() }}
    # タグは動かせるので、完全なコミット SHA で固定する (docs/SETUP.md の 4)。
    uses: HyuuNyackman/agent-dev-kit/.github/workflows/stack-cloudflare-workers.yml@<コミット SHA> # v1.x.y
    with:
      install-command: pnpm install --frozen-lockfile
      build-command: pnpm build:web
      # ビルドでバンドルに埋め込む、公開してよい値 (リポジトリの Variables)。
      build-env: |
        {
          "PUBLIC_API_URL": ${{ toJSON(vars.PUBLIC_API_URL) }},
          "PUBLIC_API_KEY": ${{ toJSON(vars.PUBLIC_API_KEY) }}
        }
      # 既定のままなら書かなくてよい。
      # preview-name-prefix: pr-
      # base-branches: develop main
      # production-branch: main
    secrets:
      cloudflare_api_token: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      cloudflare_account_id: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
    permissions:
      contents: write # cleanup が、マージした PR のブランチを消すため
      pull-requests: write # preview が、URL をコメントするため
```

## 入力

| 入力 | 既定 | 内容 |
|---|---|---|
| `install-command` | (必須) | 依存を入れるコマンド。`cleanup` でも wrangler を使うために実行する |
| `build-command` | (必須) | ビルドのコマンド。wrangler の設定の `assets.directory` に出力する |
| `build-env` | `{}` | ビルドに渡す環境変数の JSON のオブジェクト (下の「ビルドの環境変数」) |
| `package-manager` | `pnpm` | `pnpm` か `npm`。pnpm なら pnpm/action-setup で入れる。setup-node のキャッシュにも使う |
| `node-version-file` | `.node-version` | Node.js の版を書いたファイル |
| `wrangler-command` | `pnpm exec wrangler` | wrangler を呼ぶコマンド (npm なら `npx wrangler`) |
| `preview-name-prefix` | `pr-` | Preview の名前の接頭辞。名前は `<接頭辞><PR の番号>` |
| `base-branches` | `develop main` | Preview を出す PR の base のブランチ (空白区切り) |
| `production-branch` | `main` | 本番に出すブランチ |
| `protected-branches` | `develop main` | マージしても消さないブランチ (`actions/delete-merged-branch` に渡す) |

## ビルドの環境変数

ビルドの環境変数は、入力の `build-env` に JSON の文字列で渡す。GitHub の再利用ワークフローには次の制約があり、ほかの形では渡せないため。

- 呼ぶ側のワークフローの `env` (workflow の上の段の `env`) は、呼ばれたワークフローに引き継がれない。
- 呼ぶジョブには `env:` を書けず、`with:` の入力の型は文字列・数・真偽だけで、名前と値の組 (mapping) は渡せない。
- 呼ばれたワークフローは、呼ぶ側の変数の名前を知らない。kit の側で `vars.<名前>` を決め打ちにすると、プロジェクトごとに違う名前を扱えない。

値は `${{ toJSON(vars.<名前>) }}` で書く。引用符や改行を含む値も、正しい JSON の文字列になる (変数がなければ `""`)。

- 公開してよい値 (バンドルに埋め込まれるもの) だけを入れる。入力はログで隠されない。`with:` では `secrets` の文脈を使えないので、Secrets は書けない。
- 名前は `[A-Za-z_][A-Za-z0-9_]*`。`GITHUB_*`・`RUNNER_*`・`ACTIONS_*`・`CLOUDFLARE_*`・`PATH`・`HOME`・`NODE_OPTIONS`・`LD_PRELOAD`・`LD_LIBRARY_PATH` は上書きできない。
- 値は文字列・数・真偽。`null`、オブジェクト、配列はジョブを失敗にする。
