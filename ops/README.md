# ops の bot

ワークスペース全体の運用の仕事を受け持つ Orca の bot。リポジトリごとではなく、Linear のワークスペースに 1 つ置く。今は linear-janitor だけ。Scout・Reporter・CI の失敗の受け取り (XCL-124・XCL-125) も、ここに足していく。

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

消す前に、消す Issue を bot のフォルダの `exports/linear-deleted-<日時>.csv` に書き出す (ID、タイトル、状態、Project、ラベル、担当者、作成日、閉じた日、URL、理由、説明。Excel で開ける UTF-8)。書き出せなければ消さない。書き出し先は設定の `exportDir` で変えられる。

決まりは [`linear-janitor/janitor.mjs`](linear-janitor/janitor.mjs) の先頭、値は bot のフォルダの `linear-janitor.json` (ひな形は [`config.example.json`](linear-janitor/config.example.json))。チームを足すときは、その設定に 1 行足す。手で残したい Issue には `keep` のラベルを付ける。

手元で確かめる:

```bash
node "$B/kit/ops/linear-janitor/janitor.mjs" check --config "$B/linear-janitor.json"              # 候補の一覧 (何も変えない)
node "$B/kit/ops/linear-janitor/janitor.mjs" delete --config "$B/linear-janitor.json" --ids XCL-1 # 消す一覧 (確認だけ)
```

毎日の automation (候補があるときだけ bot が起きる。候補がなければ precheck が 3 で終わり、AI を使わない):

```bash
orca automations create --bot ops --name "linear-janitor" \
  --trigger daily --time 04:00 --timezone Asia/Tokyo \
  --precheck "node $B/kit/ops/linear-janitor/janitor.mjs check --config $B/linear-janitor.json" \
  --prompt "linear-janitor の当番をする。手順は kit/ops/linear-janitor/BOT.md に従う。"
```

bot の手順は [`linear-janitor/BOT.md`](linear-janitor/BOT.md)。
