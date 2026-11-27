# 導入の手順

新しいリポジトリにも、既存のリポジトリにも、同じ手順で入れる。

## 1. スキルを入れる (APM)

`apm.yml` の `dependencies.apm` に足して、`apm install` する。

```yaml
dependencies:
  apm:
    - HyuuNyackman/agent-dev-kit/skills/manager
    - HyuuNyackman/agent-dev-kit/skills/commit-rules # リポジトリ独自の版がなければ
    - HyuuNyackman/agent-dev-kit/skills/pr-rules # 同上
```

`.claude/skills/` は `apm install` で戻すものなので、`.gitignore` に入れる。
**Orca のワーカーの worktree でも `apm install` が要る。** Orca のリポジトリ設定の setup に `apm install` を入れる (未検証。§7)。

## 2. AGENTS.md と PR テンプレート

- `templates/AGENTS.section.md` を `AGENTS.md` に貼り、`<...>` を埋める。manager スキルは、この表から値を読む。
- `templates/.github/pull_request_template.md` を `.github/` に置く (pr-rules の本文と同じ形)。

## 3. 権限の設定

`templates/.claude/settings.json` を `.claude/settings.json` に置く (既にあれば `deny` を足す)。
これは補助でしかない。自動承認のモードでは効かない場合があり、`git push origin HEAD:develop` のような書き方も防げない。最終的な防御は §5 の GitHub の設定。

## 4. CI と自動マージ

- `.github/workflows/auto-merge.yml` から、再利用ワークフローを呼ぶ (書き方は `agent-auto-merge.yml` の先頭のコメント)。agent-dev-kit は private なので、呼べるのは private のリポジトリだけ。agent-dev-kit の Settings → Actions → General → Access で、持ち主のリポジトリからのアクセスを許す。
- 必須チェックにするもの: lint・typecheck・test、DB のテスト、Claude のレビュー (claude-code-action)。
- リポジトリの設定で「Allow auto-merge」を有効にする。

## 5. GitHub のブランチ保護 (AI にマージさせないための本体)

- `develop`: PR 必須、必須チェック、force push と削除の禁止。承認の人数は 0 (一人の運用で、自分の PR は承認できないため)。
- `main`: 上に加えて、管理者にも必須チェックを強制する。`develop → main` の PR は人がマージする。
- `agent/*`・`feature/*` は保護しない。

## 6. Orca の設定

1. Orca のスキル: `orca skills install --skill orca-cli --skill orchestration --skill orca-linear`
2. リポジトリの base ref を `origin/develop` にする: `orca repo set-base-ref`
3. ブランチ名の接頭辞 (Settings → Git) は `agent` に**しない**。人が Orca で作る worktree のブランチも `agent/` になり、push すると自動でマージされてしまう。ワーカーは spec のブランチ名に `git switch -c` で切り替える。
4. setup のスクリプトを `pnpm install && apm install --frozen` にする (プロジェクトの設定)。
5. Linear をつなぐ: `orca linear connect`
6. 定期実行 (Scout・Reporter) は `docs/automations.md`。

## 7. 動作の確認

小さな Issue 1 件で、次を確かめる。

- [ ] ゲート A〜C で、Manager が止まって返事を待つ
- [ ] ゲート C の前に、ワーカーが起動しない
- [ ] ワーカーの worktree に `AGENTS.md` と `.claude/skills/manager` がある (setup の `apm install`)
- [ ] ワーカーのブランチが `agent/<key>-<slug>` になり、コミットが commit-rules に従う
- [ ] ワーカーが CI を待ち、失敗を直す
- [ ] CI が通ると自動でマージされ、落ちるとマージされない
- [ ] `local-db` のタスクが同時に 1 つしか動かない
- [ ] Manager が PR をマージしない
