# Obsidian の vault (消した Linear の Issue を残す)

linear-janitor は、Linear の Issue を消す前に、Issue と Project を Obsidian の vault に Markdown で書く。vault は開発以外のメモにも使う 1 つのもので、private の git リポジトリで PC の間を同期する。

## 1. vault を作る

1. Obsidian を入れる。WSL を使う PC でも、**Windows 版**を入れる (WSL の中で GUI を動かすと遅く、不具合が多い)。
2. vault のフォルダを作る。例: `C:\Users\<you>\obsidian-vault`。
   - `Documents` や OneDrive が同期するフォルダの下には置かない (git と OneDrive が同じファイルを取り合う)。
   - Windows Defender の除外に入れると軽くなる。
3. Obsidian で「フォルダを保管庫として開く」から、そのフォルダを開く。

### WSL 版にしない理由

WSL に Linux 版を入れ (Flatpak + WSLg)、vault も WSL に置く構成もある。WSL のファイル名 (`>` など、Windows で使えない文字) を含むリポジトリをそのまま開きたいときは、そのほうがよい。ここでは次の理由で Windows 版にする。

- **日本語入力**: WSLg のアプリでは Windows の IME が使えず、fcitx5 + Mozc を入れる。変換のキーや候補の表示が不完全なことがある。日々のメモや記事を書くには向かない。
- **Obsidian Git**: Flatpak 版は sandbox の中で動き、git や SSH の鍵に届かないことがある (Obsidian Git の作者も勧めていない)。
- **よく言われる問題が、この構成では起きない**:
  - `\wsl$` の vault を Windows 版で開くと、ファイルの見張りが `EISDIR` で失敗することがある → vault は C: に置くので、`\wsl$` を通らない。
  - Windows で clone すると、Linux で作ったファイル名が使えないことがある → vault は Windows で作り、janitor はファイル名から使えない文字を除く。
  - WSL2 では、Windows 側の変更が WSL の inotify に届かない → 向きが逆で、ここでは WSL が書き、Windows の Obsidian が見張る。WSL から `/mnt/c` に書いたファイルを、Windows の見張り (FileSystemWatcher) が拾うことを確かめた。
- **欠点**: WSL から `/mnt/c` の読み書きは遅い。janitor が 1 日に数ファイル書くだけなら困らない。エージェントが vault を大量に読み書きするようになったら、見直す。

フォルダの例 (janitor が書くのは `Dev/<repo>/` の中だけ):

```text
obsidian-vault/
├─ Inbox/  Ideas/  Articles/  Templates/
└─ Dev/
   └─ x-clone/
      ├─ Projects/<Project 名>/<Project 名>.md   Project のノート
      │                       /XCL-140.md         Issue のノート
      └─ No Project/<年>/XCL-150.md               Project に入っていない Issue
```

## 2. private の git で同期する

1. GitHub に private のリポジトリを作る (例: `obsidian-vault`)。
2. vault のフォルダで `git init` し、`.gitignore` を置いて push する。

   ```gitignore
   .obsidian/workspace*.json
   .obsidian/cache
   .trash/
   ```

3. Obsidian のコミュニティプラグイン **Obsidian Git** を入れ、自動の commit・push・pull の間隔 (例: 10 分) と、起動時の pull をオンにする。
4. 別の PC (Mac など) では、リポジトリを clone して vault として開き、同じプラグインを入れる。

git を動かすのは Obsidian Git だけにする。janitor は WSL からファイルを書くだけで、git には触らない (Windows と WSL の git が同じリポジトリを触ると、改行やファイルの権限で余計な差分が出る)。janitor が書いたノートは、次に Obsidian が開いているときに push される。

## 3. janitor の設定

ops の bot のフォルダの `linear-janitor.json` に、vault の場所と書き出し先を書く (git に入れない)。

```json
{
  "vault": "/mnt/c/Users/<you>/obsidian-vault",
  "maxIssues": 200,
  "teams": { "XCL": { "archiveDir": "Dev/x-clone" } }
}
```

`vault` がないか、そのフォルダがなければ、janitor は何も消さない。

## 4. ノートの形

- **Issue のノート** (`XCL-140.md`): frontmatter に `type: linear-issue`、タイトル、Project・マイルストーン・親・子・関連・blocks をリンクで、状態・ラベル・担当・作成日・閉じた日・GitHub の Issue と PR のリンクを書く。本文は説明とコメント (古い順)。
- **Project のノート**: Project の説明 (計画の一覧の「未作成」も含む) と、Issue をマイルストーンごとに並べた一覧 (サブ Issue は字下げ)。Project の Issue を消すたびに書き直す。
- ファイル名は Issue の ID だけにする。タイトルが変わっても、後から書く Issue からのリンク (`[[XCL-140]]`) が切れない。タイトルでも探せるよう、`aliases` に入れる。
- まだ消していない Issue へのリンクは「未作成」になり、その Issue を書いたときにつながる。
- 画像は残さない (Linear の画像の URL は、Issue を消すと開けなくなる)。

## 5. 一覧を見る (Bases)

Obsidian の標準の **Bases** で表を作る。`Dev/x-clone/` で新しいベースを作り、フィルターを「`type` が `linear-issue`」にして、列に `title`・`project`・`state`・`labels`・`closed` を足す。Project ごとに見るときは `project` で並べ替えるか、`type` が `linear-project` のベースを別に作る。グラフビューでは、親子と関連のつながりが見える。
