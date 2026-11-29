# stacks/supabase

Supabase を使うリポジトリに共通の CI の部品。kit の共通の手順 (`docs/SETUP.md`) とは別に、使うリポジトリだけが入れる。

| 部品 | 内容 |
|---|---|
| `.github/workflows/stack-supabase-migrate.yml` | マイグレーションの変更があるときだけ、PR で dry-run (`supabase db push --remote --dry-run`)、本番のブランチへの push で本番に適用する |
| `.github/workflows/stack-supabase-db-test.yml` | 指定したパスに変更があるときだけ、ローカルの Supabase (native runtime) で pgTAP (`supabase test db`) を実行し、本番ではなくローカルに繋いだことを確かめる |
| `stacks/supabase/actions/start-local/` | テスト用のローカルの Supabase を native runtime で起動し、接続先を環境変数で渡すアクション (E2E などで使う) |

変更の判定には kit の `actions/changed` を使う。ワークフローの中で使う kit のアクションは、呼んだワークフローと同じコミットから取る (`job.workflow_repository`・`job.workflow_sha`)。

## 前提

- `supabase/` (`config.toml`、`migrations/`、`tests/` の pgTAP) がリポジトリにある。別の場所なら `workdir` で、その親のディレクトリを渡す。
- Supabase CLI の版を、ローカルの CLI と、下の 3 か所 (migrate・db-test・start-local) で揃える。上げるときは同時に変える。
- DB テストとローカルの起動は、Supabase CLI の native runtime (実験的な機能。`SUPABASE_EXPERIMENTAL_STACK=1`) を使う。Docker は使わない。
- kit は public であること。ワークフローは、呼ぶ側の `GITHUB_TOKEN` で kit を checkout する。
- 呼ぶ側の CI の入口は、`pull_request` (`closed` を含めてよい。閉じた PR では何もしない)、本番のブランチへの `push`、`workflow_dispatch` で動かす。変更の判定のため、PR では base との差、push では前のコミットとの差を見る。比較元がないとき (手動実行など) は変更ありとして扱う。

## Secrets

| 名前 (例) | 種類 | 使う部品 | 内容 |
|---|---|---|---|
| `SUPABASE_ACCESS_TOKEN` | Secret | migrate | Supabase のアクセストークン |
| `SUPABASE_DB_PASSWORD` | Secret | migrate | 本番の DB のパスワード |
| `SUPABASE_PROJECT_REF` | Secret | migrate | 本番のプロジェクトの ref |

名前は呼ぶ側で決めてよい。Secrets は `secrets: inherit` ではなく、下の例のように 1 つずつ渡す。fork からの PR には Secrets が渡らないので、dry-run は同じリポジトリのブランチからの PR だけで動く。Dependabot の PR にも Actions の Secrets は渡らないが、マイグレーションを変えないので dry-run は動かない。

## 呼び出し側の例

`<SHA>` は kit の完全なコミット SHA (`docs/SETUP.md` の 4)。

### マイグレーションと DB テスト (CI の入口の jobs)

```yaml
# .github/workflows/ci.yml
on:
  push:
    branches: [main, develop]
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, closed]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    # lint・型・テスト (省略)

  db-test:
    if: github.event_name != 'pull_request' || github.event.action != 'closed'
    uses: HyuuNyackman/agent-dev-kit/.github/workflows/stack-supabase-db-test.yml@<SHA> # v1.x.y
    with:
      supabase-cli-version: 3.3.0
      # kit の版を上げたときにも動くように、この呼び出しを書いたファイルも入れる。
      paths: supabase .github/workflows/ci.yml
      # exclude: studio,functions,realtime,analytics,pooler,mail # 起動しないサービス (既定)

  supabase:
    # check が落ちたときは本番に流さない。
    needs: check
    if: ${{ !cancelled() && !failure() }}
    uses: HyuuNyackman/agent-dev-kit/.github/workflows/stack-supabase-migrate.yml@<SHA> # v1.x.y
    with:
      supabase-cli-version: 3.3.0
      # production-branch: main # 本番に適用するブランチ (既定)
      # dry-run-base-branches: '["develop", "main"]' # dry-run する PR の向き先 (既定)
      # migrations-path: supabase/migrations # 既定
    secrets:
      access_token: ${{ secrets.SUPABASE_ACCESS_TOKEN }}
      db_password: ${{ secrets.SUPABASE_DB_PASSWORD }}
      project_ref: ${{ secrets.SUPABASE_PROJECT_REF }}
```

DB テストを必須チェックにするなら、`db-test / db-test` を `.github/branch-protection.json` に足す。変更がないときはスキップになり、必須チェックでは成功の扱いになる。

### ローカルの Supabase に繋ぐ E2E

```yaml
    steps:
      - uses: actions/checkout@<SHA> # vX.Y.Z
      - uses: HyuuNyackman/agent-dev-kit/stacks/supabase/actions/start-local@<SHA> # v1.x.y
        with:
          supabase-cli-version: 3.3.0
          # アプリが読む環境変数の名前 (既定は SUPABASE_URL・SUPABASE_PUBLISHABLE_KEY)
          url-env: EXPO_PUBLIC_SUPABASE_URL
          key-env: EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY
      - run: pnpm e2e
```

native runtime はキーを検証しないので、key には形だけの値が入る。
