# ops の bot

ワークスペース全体の運用の仕事を受け持つ Orca の bot。リポジトリごとではなく、Linear のワークスペースに 1 つ置く。今は linear-janitor だけ。Scout・Reporter・CI の失敗の受け取り (XCL-124・XCL-125) も、ここに足していく。

## bot を作る

Orca で `ops` という名前の bot を作り、agent-dev-kit (と、見張るリポジトリ) の worktree を渡す。

- 目的 (purpose): `Linear と GitHub の運用の当番。決まりと設定に従って片付け・見張り・報告をし、迷ったら消さずに人に聞く。`
- worktree: agent-dev-kit の main (ops/ の道具と手順を読むため。設定は読まない)

ワークスペースごとの設定 (チームのキー、Project の名前、見張るリポジトリなど) は git に入れず、bot のフォルダに置く。ひな形は各道具の `*.example.json`。

```bash
cp ops/linear-janitor/config.example.json ~/.orca/bots/ops/linear-janitor.json   # チームのキーなどを書き換える
```

API キーは bot に渡さず、bot のフォルダの外に置く (bot が自由に読むフォルダに秘密を置かないため):

```bash
mkdir -p ~/.config/agent-dev-kit && chmod 700 ~/.config/agent-dev-kit
printf '%s' '<Linear の個人の API キー>' > ~/.config/agent-dev-kit/linear-api-key
chmod 600 ~/.config/agent-dev-kit/linear-api-key
```

## linear-janitor (閉じた Issue を消す)

終わった作業を片付け、Linear に今の作業だけが見える状態を保つため、閉じた Issue を消す。GitHub の Issue は残る。消した Issue は、Linear の「最近削除した項目」に 30 日残る。

決まりは [`linear-janitor/janitor.mjs`](linear-janitor/janitor.mjs) の先頭、値は `~/.orca/bots/ops/linear-janitor.json` (ひな形は [`config.example.json`](linear-janitor/config.example.json))。チームを足すときは、その設定に 1 行足す。手で残したい Issue には `keep` のラベルを付ける。

手元で確かめる:

```bash
C=~/.orca/bots/ops/linear-janitor.json
node ops/linear-janitor/janitor.mjs check --config $C              # 候補の一覧 (何も変えない)
node ops/linear-janitor/janitor.mjs delete --config $C --ids XCL-1 # 消す一覧 (確認だけ)
```

毎日の automation (候補があるときだけ bot が起きる。候補がなければ precheck が 3 で終わり、AI を使わない):

```bash
orca automations create --bot ops --name "linear-janitor" \
  --trigger daily --time 04:00 --timezone Asia/Tokyo \
  --precheck "node <agent-dev-kit のパス>/ops/linear-janitor/janitor.mjs check --config <ホーム>/.orca/bots/ops/linear-janitor.json" \
  --prompt "linear-janitor の当番をする。手順は <agent-dev-kit のパス>/ops/linear-janitor/BOT.md に従う。"
```

bot の手順は [`linear-janitor/BOT.md`](linear-janitor/BOT.md)。
