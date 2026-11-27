# 定期実行 (Manager の起動・Scout・Reporter)

Orca の automation で動かす。コマンドは Orca 1.4.278 の `orca automations create --help` に合わせた。**まだ実機で試していない。**

## 前提として知っておくこと

- **bot は持ち主として動く。持ち主の操作 (ラベル・コメント・Linear の変更) では起動しない。** 例外は、CI の結果、PR のマージ・クローズ・競合、デプロイなど (`orca automations trigger-options`)。人が Issue を Todo に動かしても、それだけでは何も起きない。定期実行か、CI のイベントで起動する。
- `--precheck <command>` は、実行の前にコマンドだけを走らせる。終了コードが 0 以外なら、その回は AI を呼ばずに飛ばす (トークンを使わない)。
- `--repo` を指定すると、実行のたびに新しい worktree ができる。既存の worktree で動かすときは `--workspace` を使う。
- PC の電源と Orca が入っている間しか動かない。

## Manager の起動 (承認済みの Issue があるときだけ)

人が Cycle の Issue を Todo に動かした後、平日の朝に Manager を起こす。Todo がなければ、precheck で飛ばす。

```bash
orca automations create --name "manager" \
  --trigger weekdays --time 09:00 --timezone Asia/Tokyo \
  --provider claude --workspace <main の worktree> \
  --precheck "orca linear list-issues --team <KEY> --cycle <今の Cycle> --state Todo --json | jq -e '<件数が 1 以上>'" \
  --prompt "/manager 今の Cycle の Todo の Issue を、手順 4 から進める。"
```

- precheck の `--cycle` の指定 (今の Cycle を名前で指せるか) と、JSON の形は未確認。試して埋める。
- Todo の Issue は、ワーカーがコミットすると In Progress に変わる (Linear の GitHub 連携)。起動済みの Issue は Todo に残らないので、二重に起動しない。

## Scout (見張り番)

止まった Issue と、取りこぼした CI の失敗を拾って報告する。直すのは Manager か人。

```bash
orca automations create --name "scout" \
  --trigger weekdays --time 09:00 --timezone Asia/Tokyo \
  --provider claude --workspace <worktree> \
  --prompt "Scout として次を調べ、短く報告する。何も直さない。(1) Linear の In Progress のうち、3 日以上更新がない Issue。(2) agent/ ブランチの open な PR のうち、CI が失敗したまま 1 日以上たったもの (gh pr list --search 'head:agent/' --json number,title,statusCheckRollup,updatedAt)。(3) human:decision か human:task が付いて 3 日以上動いていない Issue (判断待ちと作業待ちに分ける)。それぞれに、Issue/PR の番号と、次に誰が何をすべきかを書く。"
```

## Reporter (Cycle の終わり)

Cycle の最終日に、次の Cycle の計画の案と、リリースの材料を出す。

```bash
orca automations create --name "reporter" \
  --trigger weekly --day <Cycle の最終日の曜日 0-6> --time 18:00 --timezone Asia/Tokyo \
  --provider claude --workspace <worktree> \
  --prompt "Reporter として、今の Cycle を報告する。(1) Done になった Issue と、マージされた PR。(2) 終わらなかった Issue と、止まっている理由。(3) あなたが決めること (human:decision) と、あなたがやること (human:task)。(4) develop と main の差分の要約 (リリースの PR に使う)。(5) 次の Cycle の計画の案 (優先度順)。Linear は変えない。"
```

## Manager を bot にするとき

bot は `~/.orca/bots/<name>` のフォルダで動き、リポジトリの `AGENTS.md` やスキルを読まない。bot の作成時に `--worktree` でリポジトリの worktree を渡す。慣れるまでは、bot にせず、Orca のチャットで `/manager` を呼ぶほうが確実。
