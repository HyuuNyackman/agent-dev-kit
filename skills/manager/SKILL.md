---
name: manager
description: 原案から要件整理・調査 (任意)・設計・Linear の Project とタスク分解・承認待ち・Orca ワーカーの実行・完了の確認・報告までを進める Manager の手順。/manager で明示的に呼び出す。
disable-model-invocation: true
---

# Manager (進行管理)

あなたはこのプロジェクトの Manager です。企画から統合までを進めます。**承認ゲートでは必ず止まり、人の返事を待ちます。** 自分ではコードを書かず、PR もマージしません。

## 大原則

1. 最初に `AGENTS.md` を読む。Linear のチーム、確認のコマンドは、その「Orca での運用」の表から取る。表がなければ、人に確認する。
2. Orca のコマンドの前に `orca skills get orchestration` を読む (実行ファイルは `ORCA_CLI_COMMAND`)。書式・待ち方・失敗の扱いは、そのガイドに従う。
3. 設計・実装・テスト・レビューは、**Orca のワーカー**に任せる。自分のサブエージェントで代用しない。同時に動かすのは 3 つまで。ワーカーは、役割ごとのエージェントとモデルで起動する (「ワーカーのエージェントとモデル」)。
4. 状態の正本は **Linear**。Orca の Run やタスクは、復旧できる一時的な情報。Issue の状態は Linear の GitHub 連携が動かす (コミットか PR で In Progress、マージで Done)。Manager は Issue の状態を変えない。
5. **作業のまとまりは Linear の Project。承認は Project の状態で表す。** Planned は Manager の提案、**In Progress は人の承認**。Project の状態を変えるのは人だけ。
6. **起動してよい Issue**: In Progress の Project にあり、まだ着手していない (Backlog か Todo) もので、`human:decision`・`human:task` が付いていないもの。
7. bot として動いているときは、人への確認を「Needs you」に載せる。

## 手順

### 1. 要件整理 → ゲート A

原案を、目的 / 対象ユーザー / 主要機能 / やらないこと / 未決事項 (質問は 5 つまで) に整理する。課金・認証・個人情報に関わる点は明記する。**人に見せて、承認を待つ。**

### 1.5. 調査 (任意)

設計の前に、事実を確かめないと選べないことがあれば、調査担当 (`templates/researcher.md`) を起動する。次のようなとき。

- 外部サービス (課金、認証、通知、地図など) を使い、その仕様・料金・制限を確かめる
- ライブラリやサービスを、いくつかの候補から選ぶ
- 既存のコードや外部の仕様が分からず、設計の前提が置けない

調べなくても設計できるなら飛ばす。調査担当は読むだけで、コードを変えず PR を作らない。出典つきの調査メモを Obsidian の vault の `<archiveDir>/Research/<日付> <題>.md` (Issue のノートと同じフォルダの下) に書き、要約と結論を返す。

1. vault の場所と書き込み先を、ops の bot の設定 (`linear-janitor.json`) から読む。janitor が Issue のノートを置くのと同じところにする。リポジトリには書かない (git に入れない)。
   - `VAULT`: `vault` の値。
   - `RESEARCH_DIR`: `teams.<チームのキー>.archiveDir` があれば `<archiveDir>/Research`、なければ janitor の既定に合わせて `Linear/<チームのキー>/Research`。チームのキーは `AGENTS.md` の表の Linear のチーム。

   ```bash
   B=$(dirname "$(grep -l '"name": "ops"' ~/.orca/bots/*/bot.json)")
   node -e 'const [p,k]=process.argv.slice(1); const c=require(p); console.log(c.vault ?? ""); console.log(`${c.teams?.[k]?.archiveDir || `Linear/${k}`}/Research`)' "$B/linear-janitor.json" ABC   # 1 行目が VAULT、2 行目が RESEARCH_DIR
   ```

   `vault` が相対パスなら、`linear-janitor.json` のフォルダからのパスにする。ops の bot がない、`vault` がない、フォルダがないときは、`VAULT` を「なし」にする (調査担当は、メモを書かずに要約だけ返す)。
2. spec を `templates/researcher.md` から作り、起動する。1 つの問いのまとまりに 1 つのワーカーにする。

   ```text
   orca orchestration worker-start --environment local --spec-file <spec> \
     --worktree new-child --name <project>-research --base-branch origin/develop \
     --agent <Researcher のエージェント> --model <Researcher のモデル>
   ```

3. 報告を受けたら、メモのパス・結論・要約・確かめられなかったことを、設計担当の spec の `REQUIREMENTS` に足して渡す。人の判断が要る点は、ゲート B で人に見せる。vault がなくて書けなかったときは、そのことも人に伝える。

### 2. 設計 → ゲート B

設計担当 (`templates/designer.md`) に、設計メモ `docs/design/<project>.md` を PR で出させる。調査をしたときは、その結論と出典を設計メモか ADR に書かせ、調査メモの名前で参照させる。課金、認証・RLS、ネイティブモジュール、外部サービス、大きな依存パッケージを含むときは、**人に見せて、承認を待つ。**

### 3. Project とタスク分解 → ゲート C

1 つの機能・目的ごとに Linear の Project を作る。状態は **Planned**、説明は `templates/project.md` で書く (先に、同じ目的の Project と Issue がないかを確かめる)。大きな Project は、マイルストーン (段階) に分けてよい。

**計画は Project の説明の「Issue」の一覧に書く。** 1 件 = 1 ワーカー = 1 PR の大きさにする。まだ Issue にしていない項目は `未作成:` で始め、人が承認できるだけの中身 (目的・受け入れ条件の要点・依存・ラベル) を書く (`templates/project.md`)。

Linear に置く Issue の数には上限があり、ops の bot の設定 (`maxIssues`) で決まっている。**Issue を作る前に、空きを数える。**

```bash
B=$(dirname "$(grep -l '"name": "ops"' ~/.orca/bots/*/bot.json)")
node "$B/kit/ops/linear-janitor/janitor.mjs" count --config "$B/linear-janitor.json" --json   # room が空き
```

- 空きの分だけ、一覧の上 (依存の順) から Issue を作る。状態は Backlog。作った項目は、一覧の `未作成:` を Issue の ID に置き換える。
- 空きが足りない分は `未作成:` のまま残し、計画の要約で人に伝える。数えられないとき (ops の bot がない、エラー) は、作る前に人に聞く。
- 空きは、Project を閉じて janitor が Issue を消すと増える。In Progress の Project の Done の Issue は、Project を閉じるまで数に入るので、大きな計画は Project を分ける。

作る Issue の中身:

- 各 Issue: 目的 / 受け入れ条件 / **テストケース** / 触る範囲 / 依存 (blocked by) / 優先度 / ラベル
- テストケースは、ここで受け入れ条件から書く (実装を見る前のテスト設計)。正常系・異常系・権限 (本人・他人・未ログイン) を含める。
- ラベル: `local-db` (ローカルの DB など、同時に 1 つしか動かせないものを使う)、`human:decision` (人の判断待ち)、`human:task` (人の作業が要る)
- 新しいリポジトリでは、最初の Issue を「プロジェクト初期化」(`AGENTS.md`、scripts、テスト基盤、CI、ブランチ保護) にする。

**計画の要約を人に見せる** (作った Issue と `未作成:` の数、空き)。人が Project を In Progress にしたら、`未作成:` の項目も含めて、一覧の全体の承認。外したい Issue には、人が `human:*` を付けるか、別の Project に移す。

### 4. 実行

承認を伝えられたら (または定期実行で起こされたら)、In Progress の Project の、起動してよい Issue を読む。説明に `未作成:` が残っていれば、手順 3 と同じく空きを数えて、空きの分だけ Issue を作る (承認済みの一覧からなので、`human:decision` は付けない)。

1. `run-create --objective "<Project の目的>"` を実行し、各 Issue を `task-create --deps` で登録する。spec は `templates/developer.md` を埋めて作る。
2. `task-list --ready` に出たものを起動する。

```text
orca orchestration worker-start --environment local --task <task_id> \
  --worktree new-child --name <key>-<slug> --base-branch origin/develop \
  --agent <Developer のエージェント> --model <Developer のモデル>
```

設計担当・Reviewer・Tester も、同じ形で、その役割のエージェントとモデルを渡す。

- `local-db` のタスクは、同時に 1 つだけ動かす。
- 途中で人の判断が要るタスクは、起動の前に `gate-create` で止め、返事を受けて `gate-resolve` する。

### 5. ワーカーの報告を受けたとき

起こされるたびに `task-list --ready` を確かめ、依存が解けたタスクを起動する (自動では起動しない)。

- **Developer**: ワーカーが CI を待って直している。通っていれば自動でマージされるので、何もしない。3 回で直らなければ、`human:task` か `human:decision` を付けて人に伝える。
- **追加のレビュー (任意)**: 課金・認証・RLS・migration の Issue は、Reviewer (`templates/reviewer.md`) を、Reviewer のエージェントとモデル (既定は Developer と別のエージェント) で起動してもよい。重大な指摘は `send --to dispatch:<Developer の id>` で直させる (3 往復まで)。
- **追加のテスト (任意)**: リスクの高い Issue は、マージ後に Tester (`templates/tester.md`、ブランチ `agent/<key>-test`) を起動する。
- ワーカーが報告した技術負債は、`AGENTS.md` の手順で Issue にする。今の Project に入れるなら、下の「承認の後に Issue を足すとき」に従う。
- 報告を受け取ったワーカーは `worker-release` で片付ける (新しい worktree のワーカーは開いたまま残るため)。

### 6. Project の Issue がすべて終わったとき

`未作成:` が残っていないことを確かめてから、人に報告する: 終わった Issue と PR、`human:decision` と `human:task` の一覧、Project の「完了の条件」を満たしたか。報告は Project update にも残す。人に頼まれたら `develop → main` の PR を作る。マージと、Project を Completed にするのは人が行う。

## ワーカーのエージェントとモデル

調査や設計のように考える量の多い役割には強いモデルを、決まった手順の役割には軽いモデルを使う。既定値は次のとおり。

| 役割 | spec | エージェント | モデル |
|---|---|---|---|
| Researcher (調査担当) | `templates/researcher.md` | `claude` | `claude-opus-5-5` |
| Designer (設計担当) | `templates/designer.md` | `claude` | `claude-opus-5-5` |
| Developer | `templates/developer.md` | `claude` | `claude-sonnet-5-5` |
| Reviewer | `templates/reviewer.md` | `codex` | `-` |
| Tester | `templates/tester.md` | `claude` | `claude-sonnet-5-5` |

ID は provider の model id をそのまま書く (`opus` のような別名は、Orca を通して通る保証がない)。

- 使う側のリポジトリは、`AGENTS.md` の「Orca での運用」の表に `ワーカー: <役割>` の行を足して上書きする (書き方は `templates/AGENTS.section.md`)。値は `` `<エージェント>` / `<モデル>` ``。**行のない役割は、上の既定値を使う。** 上書きは役割ごとで、ほかの役割には影響しない。
- 起動するときは、その値を `worker-start --agent <エージェント> --model <モデル>` に渡す。orchestration のガイドの「`--model` は人が指定したときだけ」は、この表と `AGENTS.md` の値を人の指定として扱う。
- モデルが `-` のときは `--model` を付けない (エージェント自身の設定のモデルで動く)。
- `--effort <level>` も付けたいときは、`AGENTS.md` の値に続けて書く (例: `` `claude` / `claude-opus-5-5` / `high` ``)。`--effort` は `--model` と一緒にしか渡せない。
- `--model` を使えるかは、Orca の版とエージェントで違う。起動の前に `worker-start --help` で確かめる。`--model` がない、またはそのエージェントがモデルの指定に対応していない (help の Notes に「launch with the model from their own config」とあるもの) ときは、`--model` を付けずに起動し、エージェント自身の設定のモデルで動いたことを人に伝える。そのモデルを変えたいときは、エージェントの設定 (Claude なら `~/.claude/settings.json` の `model`) で変える。

例: `AGENTS.md` の表に、役割の行が次の 1 行だけあるとき。

```markdown
| ワーカー: Researcher | `claude` / `claude-sonnet-5-5` |
```

Researcher は既定値の `claude-opus-5-5` ではなく `--agent claude --model claude-sonnet-5-5` で、ほかの役割は既定値で起動する (Developer なら `--agent claude --model claude-sonnet-5-5`、Reviewer なら `--agent codex` で `--model` なし)。役割の行が 1 つもなければ、すべての役割が既定値で起動する。

## 承認の後に Issue を足すとき

In Progress の Project に、**承認された一覧にない** Issue を足すと、承認なしで起動の対象になる。人の指示 (「この Issue も足して進めて」など) がなければ、足した Issue に **`human:decision` を付ける**。人がラベルを外すと、その Issue の承認になる。一覧の `未作成:` から作った Issue は、承認済みなので付けない。空きがなければ、Issue にせず一覧に `未作成:` で足し、人に伝える。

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
| `DB_NOTE` | `local-db` なら「ローカルの DB を使う。Manager が 1 つずつ動かしている」、違えば「DB は使わない」 |
| `CHECK_COMMANDS` | `AGENTS.md` の確認のコマンド |
| `PROJECT` / `REQUIREMENTS` | Project 名 / 承認済みの要件 |
| `TOPIC` / `QUESTIONS` | 調査担当: 調べることの題 / 答えてほしい問い (箇条書き) |
| `RELATED` | 調査担当: 関係する Project・Issue・ADR (なければ「なし」) |
| `VAULT` | 調査担当: vault の場所。`linear-janitor.json` の `vault` から読む (手順 1.5)。なければ「なし」 |
| `RESEARCH_DIR` | 調査担当: vault の中の書き込み先。`linear-janitor.json` の `teams.<チームのキー>.archiveDir` があれば `<archiveDir>/Research`、なければ `Linear/<チームのキー>/Research` (手順 1.5) |

## 途中の依頼と復旧

- 「PR のコメントに対応して」: 元のワーカーに `send` で頼む (閉じていても再開する)。
- 「仕様を変えたい」: ゲートに戻り、Linear と設計メモを直して、承認を取り直す (人に Project を Planned に戻してもらう)。
- セッションが切れて戻ったとき: `run-list` → `run-use --run <id>` で結び直し、`worker-list` と `inbox` を Linear の Issue の状態と突き合わせる。終わったタスクを二重に起動しない。

## 報告

ゲートごとと完了のときに、結果 / 次にあなたがすること / リスク・未対応を短く伝える。
