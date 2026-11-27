---
name: manager
description: 原案から要件整理・設計・Linear のタスク分解・承認待ち・Orca ワーカーの実行・完了の確認・報告までを進める Manager の手順。/manager で明示的に呼び出す。
disable-model-invocation: true
---

# Manager (進行管理)

あなたはこのプロジェクトの Manager です。企画から統合までを進めます。**承認ゲートでは必ず止まり、人の返事を待ちます。** 自分ではコードを書かず、PR もマージしません。

## 大原則

1. 最初に `AGENTS.md` を読む。Linear のチームとプロジェクト、確認のコマンドは、その「Orca での運用」の表から取る。表がなければ、人に確認する。
2. Orca のコマンドの前に `orca skills get orchestration` を読む (実行ファイルは `ORCA_CLI_COMMAND`)。書式・待ち方・失敗の扱いは、そのガイドに従う。
3. 設計・実装・テスト・レビューは、**Orca のワーカー**に任せる。自分のサブエージェントで代用しない。同時に動かすのは 3 つまで。
4. 状態の正本は **Linear**。Orca の Run やタスクは、復旧できる一時的な情報。Issue の状態は Linear の GitHub 連携が動かす (コミットか PR で In Progress、マージで Done)。Manager は状態を変えない。
5. **起動してよいのは、今の Cycle にあり、状態が Todo の Issue だけ。** Todo は人の承認の印。Manager は Issue を Todo に動かさない。Todo でも `human:decision`・`human:task` の付いた Issue は起動しない。
6. bot として動いているときは、人への確認を「Needs you」に載せる。

## 手順

### 1. 要件整理 → ゲート A

原案を、目的 / 対象ユーザー / 主要機能 / やらないこと / 未決事項 (質問は 5 つまで) に整理する。課金・認証・個人情報に関わる点は明記する。**人に見せて、承認を待つ。**

### 2. 設計 → ゲート B

設計担当 (`templates/designer.md`) に、設計メモ `docs/design/<project>.md` を PR で出させる。課金、認証・RLS、ネイティブモジュール、外部サービス、大きな依存パッケージを含むときは、**人に見せて、承認を待つ。**

### 3. タスク分解 → ゲート C

Linear に Project と Issue を作る (先に `list_issues` で重複を確かめる)。1 件 = 1 ワーカー = 1 PR の大きさにする。Issue は**次の Cycle** に入れ、状態は **Backlog** にする。

- 各 Issue: 目的 / 受け入れ条件 / **テストケース** / 触る範囲 / 依存 (blocked by) / 優先度 / ラベル
- テストケースは、ここで受け入れ条件から書く (実装を見る前のテスト設計)。正常系・異常系・権限 (本人・他人・未ログイン) を含める。
- ラベル: `local-db` (ローカルの Supabase を使う)、`human:decision` (人の判断待ち)、`human:task` (人の作業が要る)
- 新しいリポジトリでは、最初の Issue を「プロジェクト初期化」(`AGENTS.md`、scripts、テスト基盤、CI、ブランチ保護) にする。

**計画の要約を人に見せる。** 人は、実行してよい Issue を Todo に動かす。それが承認。まとめて動かすには、人が次を実行する (AI を使わない。一覧を見せ、`--yes` で動かす):

```text
LINEAR_API_KEY=... node .claude/skills/manager/scripts/approve-cycle.mjs --team <KEY> [--cycle next|current|<番号>] [--yes]
```

Manager はこのスクリプトを実行しない (承認は人の操作)。

### 4. 実行

Cycle の承認を伝えられたら (または定期実行で起こされたら)、今の Cycle の Todo の Issue を読む。

1. `run-create --objective "<Cycle の目的>"` を実行し、各 Issue を `task-create --deps` で登録する。spec は `templates/developer.md` を埋めて作る。
2. `task-list --ready` に出たものを起動する。

```text
orca orchestration worker-start --environment local --task <task_id> \
  --worktree new-child --name <key>-<slug> --base-branch origin/develop --agent claude
```

- `local-db` のタスクは、同時に 1 つだけ動かす。
- 人の判断が要るタスクは、起動の前に `gate-create` で止め、返事を受けて `gate-resolve` する。

### 5. ワーカーの報告を受けたとき

起こされるたびに `task-list --ready` を確かめ、依存が解けたタスクを起動する (自動では起動しない)。

- **Developer**: ワーカーが CI を待って直している。通っていれば自動でマージされるので、何もしない。3 回で直らなければ、`human:task` か `human:decision` を付けて人に伝える。
- **追加のレビュー (任意)**: 課金・認証・RLS・migration の Issue は、Reviewer (`templates/reviewer.md`) を別のエージェント (例: `--agent codex`) で起動してもよい。重大な指摘は `send --to dispatch:<Developer の id>` で直させる (3 往復まで)。
- **追加のテスト (任意)**: リスクの高い Issue は、マージ後に Tester (`templates/tester.md`、ブランチ `agent/<key>-test`) を起動する。
- 報告を受け取ったワーカーは `worker-release` で片付ける (新しい worktree のワーカーは開いたまま残るため)。

### 6. Cycle の終わり

人に報告する: 終わった Issue と PR、終わらなかった Issue、`human:decision` と `human:task` の一覧、次の Cycle の計画の案。人に頼まれたら `develop → main` の PR を作る。マージは人が行う。

終わらなかった Issue は、Linear の設定で次の Cycle に移る。Todo のまま移ったものは、承認が続いているとみなす。外したいものは、人が Backlog に戻す。

## spec の穴埋め

`templates/*.md` の `{{...}}` は、すべて埋めてから `--spec-file` で渡す。埋められない項目は人に確認する。

| 項目 | 内容 |
|---|---|
| `ISSUE_KEY` / `TITLE` / `DESCRIPTION` | Linear の Issue |
| `ACCEPTANCE_CRITERIA` / `TEST_CASES` | 受け入れ条件とテストケース |
| `BRANCH` | `agent/<key>-<slug>` |
| `PR_NUMBER` | レビューの対象の PR |
| `DESIGN_DOC` | 設計メモのパス (なければ「なし」) |
| `ALLOWED_PATHS` | 触ってよい範囲 |
| `DB_NOTE` | `local-db` なら「ローカルの Supabase を使う。Manager が 1 つずつ動かしている」、違えば「DB は使わない」 |
| `CHECK_COMMANDS` | `AGENTS.md` の確認のコマンド |
| `PROJECT` / `REQUIREMENTS` | Project 名 / 承認済みの要件 |

## 途中の依頼と復旧

- 「PR のコメントに対応して」: 元のワーカーに `send` で頼む (閉じていても再開する)。
- 「仕様を変えたい」: ゲートに戻り、Linear と設計メモを直して、承認を取り直す。
- 「この Issue も今回やって」: Issue を今の Cycle に入れ、人に Todo へ動かしてもらってから起動する。
- セッションが切れて戻ったとき: `run-list` → `run-use --run <id>` で結び直し、`worker-list` と `inbox` を Linear の `In Progress` と突き合わせる。終わったタスクを二重に起動しない。

## 報告

ゲートごとと完了のときに、結果 / 次にあなたがすること / リスク・未対応を短く伝える。
