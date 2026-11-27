# 定期実行 (Scout・Reporter)

Orca の automation で動かす。コマンドは Orca 1.4.278 の `orca automations create --help` に合わせた。**まだ実機で試していない。**

## 前提として知っておくこと

- **bot は持ち主として動く。持ち主の操作 (ラベル・コメント・Linear の変更) では起動しない。** 例外は、CI の結果、PR のマージ・クローズ・競合、デプロイなど (`orca automations trigger-options`)。そのため、`bot:scout` のようなラベルで起動する形は使えない。定期実行か、CI のイベントで起動する。
- `--repo` を指定すると、実行のたびに新しい worktree ができる。読むだけの仕事は `--workspace` で既存の worktree を使う。
- PC の電源と Orca が入っている間しか動かない。

## Scout (見張り番)

止まった Issue と、取りこぼした CI の失敗を拾って報告する。直すのは Manager か人。

```bash
orca automations create --name "scout" \
  --trigger weekdays --time 09:00 --timezone Asia/Tokyo \
  --provider claude --workspace <worktree> \
  --prompt "Scout として次を調べ、短く報告する。何も直さない。(1) Linear の In Progress / In Review のうち、3 日以上更新がない Issue。(2) agent/ ブランチの open な PR のうち、CI が失敗したまま 1 日以上たったもの (gh pr list --search 'head:agent/' --json number,title,statusCheckRollup,updatedAt)。(3) human:decision か human:task が付いて 3 日以上動いていない Issue (判断待ちと作業待ちに分ける)。それぞれに、Issue/PR の番号と、次に誰が何をすべきかを書く。"
```

CI の失敗をすぐ拾いたいときは、bot の `--on "github.ci_failed in=<owner/repo>"` を使う (bot を作った後)。

## Reporter (週次の報告)

```bash
orca automations create --name "reporter" \
  --trigger weekly --day 5 --time 17:00 --timezone Asia/Tokyo \
  --provider claude --workspace <worktree> \
  --prompt "Reporter として、今週の進捗を報告する。(1) 今週 Done になった Linear の Issue と、マージされた PR。(2) 残っている Issue と、止まっている理由。(3) あなたが決めること (human:decision) と、あなたがやること (human:task) の一覧。(4) 来週の計画の案 (優先度順、5 件まで)。計画の案は案であり、Linear は変えない。"
```

## Manager を bot にするとき

bot は `~/.orca/bots/<name>` のフォルダで動き、リポジトリの `AGENTS.md` やスキルを読まない。bot の作成時に `--worktree` でリポジトリの worktree を渡す。慣れるまでは、bot にせず、Orca のチャットで `/manager` を呼ぶほうが確実。
