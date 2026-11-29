# ops の bot

ワークスペース全体の運用の仕事を受け持つ Orca の bot。リポジトリごとではなく、Linear のワークスペースに 1 つ置く。今は linear-janitor と manager-precheck。Scout・Reporter・CI の失敗の受け取りも、ここに足していく。

## bot を作る

Orca で `ops` という名前の bot を作る。目的 (purpose): `Linear と GitHub の運用の当番。決まりと設定に従って片付け・見張り・報告をし、迷ったら消さずに人に聞く。`

bot のフォルダは `~/.orca/bots/<フォルダ名>`。フォルダ名は、bot を最初に作ったときの名前のまま (後で名前を変えても変わらない)。探すには:

```bash
B=$(dirname "$(grep -l '"name": "ops"' ~/.orca/bots/*/bot.json)"); echo "$B"
```

bot のフォルダに、agent-dev-kit へのリンクと設定を置く。bot は自分のフォルダの中を読むので、worktree を渡さなくてよい。ワークスペースごとの設定 (チームのキー、Project の名前、見張るリポジトリなど) は git に入れない。ひな形は各道具の `*.example.json`。

```bash
ln -sfn <agent-dev-kit のパス> "$B/kit"
cp "$B/kit/ops/linear-janitor/config.example.json" "$B/linear-janitor.json"   # チームのキーなどを書き換える
```

bot の SOUL.md には、`kit/ops/` が道具と手順、`*.json` が設定であること、書き換えないことを書く。

API キーは bot に渡さず、bot のフォルダの外に置く (bot が自由に読むフォルダに秘密を置かないため):

```bash
mkdir -p ~/.config/agent-dev-kit && chmod 700 ~/.config/agent-dev-kit
printf '%s' '<Linear の個人の API キー>' > ~/.config/agent-dev-kit/linear-api-key
chmod 600 ~/.config/agent-dev-kit/linear-api-key
```

## linear-janitor (閉じた Issue を消す)

終わった作業を片付け、Linear に今の作業だけが見える状態を保つため、閉じた Issue を消す。GitHub の Issue は残る。消した Issue は、Linear の「最近削除した項目」に 30 日残る。

消す前に、Issue と Project を Obsidian の vault に Markdown で残す。書けなければ消さない。vault の作り方とノートの形は [`docs/obsidian.md`](../docs/obsidian.md)。

設定 (`linear-janitor.json`) の項目:

| 項目 | 内容 |
|---|---|
| `vault` | Obsidian の vault の場所 (WSL なら `/mnt/c/Users/<you>/obsidian-vault`)。ないと消さない |
| `maxIssues` | Linear に置く Issue の上限。`count` が空きを出し、Manager は空きの分だけ Issue を作る |
| `teams.<キー>.archiveDir` | vault の中の書き出し先 (例: `Dev/my-project`)。既定は `Linear/<キー>` |
| `teams.<キー>.noProjectDays` | Project なしの Issue を、閉じてから何日で消すか (既定 7) |
| `teams.<キー>.deleteCanceled` | Canceled の Issue も消すか (既定 true) |
| `teams.<キー>.keepProjects` / `keepLabel` | 消さない Project の名前 / ラベル (既定 `keep`) |

決まりは [`linear-janitor/janitor.mjs`](linear-janitor/janitor.mjs) の先頭、値は bot のフォルダの `linear-janitor.json` (ひな形は [`config.example.json`](linear-janitor/config.example.json))。チームを足すときは、その設定に 1 行足す。手で残したい Issue には `keep` のラベルを付ける。

手元で確かめる:

```bash
node "$B/kit/ops/linear-janitor/janitor.mjs" check --config "$B/linear-janitor.json"              # 候補の一覧 (何も変えない)
node "$B/kit/ops/linear-janitor/janitor.mjs" delete --config "$B/linear-janitor.json" --ids ABC-1 # 消す一覧 (確認だけ)
node "$B/kit/ops/linear-janitor/janitor.mjs" count --config "$B/linear-janitor.json"              # Issue の数と、上限までの空き
```

毎日の automation (候補があるときだけ bot が起きる。候補がなければ precheck が 3 で終わり、AI を使わない):

```bash
orca automations create --bot ops --name "linear-janitor" \
  --trigger daily --time 04:00 --timezone Asia/Tokyo \
  --precheck "node $B/kit/ops/linear-janitor/janitor.mjs check --config $B/linear-janitor.json" \
  --prompt "linear-janitor の当番をする。手順は kit/ops/linear-janitor/BOT.md に従う。"
```

bot の手順は [`linear-janitor/BOT.md`](linear-janitor/BOT.md)。

## manager-precheck (Manager を起こすか決める)

Manager の定期実行 ([`docs/automations.md`](../docs/automations.md)) の precheck。起こす理由があるときだけ 0 で終わり、なければ 3 で終わって、その回は AI を使わずに飛ばす。エラーは 2。

起こす理由:

- In Progress の Project に、起動してよい Issue がある (Backlog か Todo で、`human:decision`・`human:task` が付いていない)
- In Progress の Project の説明に `未作成:` の項目が残っていて、Issue を作る空きがある (空きは `count` と同じく `maxIssues` から数える。`maxIssues` がなければ、空きはあるものとする)

設定は linear-janitor と同じ `linear-janitor.json` を使い、`teams` のチームの Issue と Project だけを見る。`--team ABC` で、そのチームだけにする。API キーも linear-janitor と同じ。

```bash
node "$B/kit/ops/manager-precheck/precheck.mjs" --config "$B/linear-janitor.json" --team ABC          # 起動してよい Issue と、未作成: の数
node "$B/kit/ops/manager-precheck/precheck.mjs" --config "$B/linear-janitor.json" --team ABC --json   # 同じものを JSON で
```
