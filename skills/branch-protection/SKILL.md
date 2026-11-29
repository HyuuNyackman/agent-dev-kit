---
name: branch-protection
description: develop と main のブランチ保護と、リポジトリの自動マージの設定を、設定ファイルの必須チェックから適用する。リポジトリの管理者が、人の手で、手元から実行する。CI やワーカーからは実行しない。
disable-model-invocation: true
---

# ブランチ保護の適用

AI にマージさせないための本体 (`docs/SETUP.md` の §5) を、GitHub に適用する。
利用側のリポジトリに固有なのは、必須チェックの名前とブランチの名前だけで、それを設定ファイルから読む。
何度実行しても同じ結果になる (保護は `PUT` で丸ごと置き換え、リポジトリの設定は `PATCH` で同じ値にする)。

## いつ・誰が

- **リポジトリの管理者が、管理者の権限がある `gh` でログインして、手元で実行する。** CI からは実行しない (管理者の token を CI に置かない)。エージェント (Manager・ワーカー) も実行しない。
- 実行するのは次のとき。
  - リポジトリを導入したとき。
  - 必須チェックを足す・消す・名前を変えるとき (ジョブの名前を変えたときも)。設定ファイルを直して、再実行する。
  - このスキルの版を上げて、適用の中身が変わったとき。
- 必須チェックの名前は、PR のチェックの一覧に出る表記にする。再利用ワークフローから呼ぶジョブは `<呼ぶ側のジョブ名> / <中のジョブ名>` になる。名前が違うと、そのチェックはいつまでも待ちになり、マージできない。

## 適用する中身

| 対象 | 設定 |
|---|---|
| develop | PR 必須、必須チェック (設定ファイルの一覧)、承認は 0 人、force push と削除の禁止。管理者は迂回できる (必須チェックがどうしても通らない PR を、管理者が確かめてマージする逃げ道) |
| main | develop と同じに加えて、管理者にも強制する |
| リポジトリ | 自動マージを許可する (`allow_auto_merge`)、マージの後にブランチを消す (`delete_branch_on_merge`。設定ファイルで切れる) |

承認が 0 人なのは、一人の運用では自分の PR を承認できないため。`agent/*`・`feature/*` は保護しない。
保護は丸ごと置き換えるので、GitHub の画面で足した保護の設定 (承認の人数など) は、実行すると消える。変えたいときは、このスキルを直す。

## 設定ファイル

利用側のリポジトリの `.github/branch-protection.json` に置く (例: agent-dev-kit の `templates/.github/branch-protection.json`)。

```json
{
  "required_checks": ["test / test", "ci / claude-review"],
  "develop_branch": "develop",
  "main_branch": "main",
  "delete_branch_on_merge": true
}
```

| キー | 必須 | 内容 |
|---|---|---|
| `required_checks` | はい | 必須チェックの名前の配列。空にしない。同じ名前を 2 回書かない |
| `develop_branch` | いいえ | 統合のブランチ。省くと `develop` |
| `main_branch` | いいえ | リリースのブランチ。省くと `main`。`develop_branch` と違う名前にする |
| `delete_branch_on_merge` | いいえ | マージの後に、GitHub が head のブランチを消すか (真偽値)。省くと `true`。`false` にする例: CI が PR の後片付け (Preview の削除など) を済ませてから、自分でブランチを消す (消せなければブランチが残り、気づける) |

ほかのキーがあると、書き間違いとみなして止まる。

## 実行

`gh` と `node` が要る (`jq` は要らない。JSON の読み取りと組み立ては、同じフォルダの `apply.mjs` が node で行う)。APM で入れたリポジトリでは、スクリプトは `.claude/skills/branch-protection/scripts/apply.sh` にある。

```sh
gh auth status   # 管理者の権限がある利用者か確かめる

# まず、GitHub に送る JSON を確かめる (何も送らない)
bash .claude/skills/branch-protection/scripts/apply.sh --dry-run .github/branch-protection.json

# 適用する
bash .claude/skills/branch-protection/scripts/apply.sh .github/branch-protection.json
```

- 対象のリポジトリは、今のディレクトリのリポジトリ (`gh repo view`)。別のリポジトリにするときは `--repo <owner/repo>` を付ける。
- `--dry-run` では、1 行に 1 つ、`{method, path, body}` の JSON を出す。変える要求は送らない (`--repo` を省くと、リポジトリを決めるために `gh repo view` だけを呼ぶ)。
- 設定ファイルがない・形が違うときは、GitHub に何も問い合わせずに、理由を出して止まる (終了コード 1)。
- 適用の後、GitHub の Settings → Branches で、develop と main の保護を見て確かめる。
