---
title: "npm の bypass-2FA トークンでの公開が 2027 年 2 月 28 日に終わります"
date: 2026-12-15T08:32:19+09:00
slug: "2026-12-15-npm-bypass-2fa-direct-publish-ending"
categories: ["新機能"]
tags: ["npm", "GitHub Actions"]
---
GitHub Actions のワークフローで `npm publish` を実行し、`NODE_AUTH_TOKEN` に入れたトークンで認証しているなら、2027 年 2 月 28 日までに直す必要があります。12 月 14 日に [npm が告知した変更](https://blog.github.com/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/)で、2FA を bypass する granular access token（GAT）による直接公開が終わるためです。期日は「target」と書かれていて、確定ではなく目標日です。

## 何が変わるか

その日に、直接公開の権限を持つ bypass-2FA GAT は自動で失効します。GAT 自体がなくなるわけではありません。[移行ロードマップの議論](https://github.com/orgs/community/discussions/215216)によると、読み取りと stage（後述）はこれまでどおりできます。2FA を使った手元からの直接公開も残ります。

自分が対象かどうかは、公開ジョブで使っているトークンが「2FA を bypass する設定」で、しかも書き込み権限を持っているかで決まります。トークンの一覧は npmjs.com で見られます。

## 選択肢は 2 つ

公式が示す道は、trusted publishing と staged publishing の二つです。どちらを選ぶかは、おおよそ次のように分かれると私は考えています。

```mermaid
flowchart TD
    A["CI から npm に公開したい"] --> B{"GitHub-hosted runner か"}
    B -->|"はい"| C{"公開前に人が承認したいか"}
    B -->|"いいえ"| E["stage 用トークンで staged publishing"]
    C -->|"いいえ"| D["trusted publishing で直接公開"]
    C -->|"はい"| F["trusted publishing を stage のみ許可にする"]
```

### trusted publishing（OIDC）

保存しておくトークンをなくし、ワークフローごとに発行される短命の資格情報で公開する方法です。[公式ドキュメント](https://docs.npmjs.com/trusted-publishers)によると、必要なものは次のとおりです。

- npm CLI 11.5.1 以上、Node 22.14.0 以上
- npmjs.com のパッケージ設定で Trusted Publisher を登録する。入力するのは組織またはユーザー、リポジトリ、ワークフローのファイル名（`publish.yml` のようにパスなしで拡張子まで）、任意で environment、許可する操作
- ワークフローに `id-token: write` の権限を付ける

公式の例のうち、自分のワークフローに反映するのは `permissions` の部分と、npmjs.com に登録したファイル名との一致です。

```yaml
permissions:
  id-token: write
  contents: read

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: '24'
          registry-url: 'https://registry.npmjs.org'
          package-manager-cache: false
      - run: npm ci
      - run: npm test
      - run: npm publish
```

これは公式の例からの抜粋で、私は実際には動かしていません。

つまずきやすい点は文書にいくつか書かれています。

- 登録内容は保存時に検証されません。ワークフローのファイル名や大文字小文字が違っていても、公開したときに初めてエラー（ENEEDAUTH）になります。
- `package.json` の `repository.url` が GitHub のリポジトリと完全に一致している必要があります。
- `workflow_call` で別のワークフローから公開する場合、検証されるのは呼び出し元のワークフロー名です。`id-token: write` も親子の両方に必要です。
- 新しく作った設定は 2 日以内に最初の公開を成功させないと失効します。
- 依存パッケージの `npm ci` には使えません。private な依存があるなら、読み取り専用のトークンを別に用意します。

制約は次の 4 つです。

- GitHub-hosted runner だけが対象で、self-hosted runner は未対応
- パッケージが先に存在している必要がある
- 1 パッケージに登録できる trusted publisher は 10 件まで
- 2026 年 9 月 3 日以降に作った設定は、既定では `npm stage publish` だけが許可される。直接公開したいときは、登録時に `npm publish` を許可する操作として選ぶ（古い設定はそのまま動く）

### staged publishing

CI からは `npm stage publish` で「ステージ」までを行い、人が 2FA つきで承認して初めて公開される方式です。[公式ドキュメント](https://docs.npmjs.com/staged-publishing)によると、npm CLI は 11.15.0 以上が必要です。stage 自体に 2FA は要りません。承認は `npm stage approve` か、npmjs.com の Staged Packages タブで行い、どちらも 2FA を求められます。

トークンで動かす場合は、stage 用の bypass-2FA GAT を新しく作ります。self-hosted runner や未対応の CI を使っているなら、これが選択肢になります。

注意点が二つあります。存在しないパッケージを stage すると、`0.0.0-stage` というプレースホルダが公開されます（stage した版の中身は承認されるまで公開されません）。また、`npm stage approve` などの承認系のコマンドは OIDC では使えず、人が操作する前提です。

## 移す順番

trusted publishing に移すなら、公式の移行手順に従って、先に trusted publisher を設定して動くことを確かめます。そのあとでパッケージの Publishing access を「Require two-factor authentication and disallow tokens」にして、不要になったトークンを失効させます。順番を逆にすると、公開できない期間ができます。

## まだ変わりそうなところ

モノレポで複数パッケージを一緒にリリースする場合、staged publishing は今のところ不便そうです。議論のページでは staged publishing は「MVP」と書かれていて、1〜3 月の主な作業として改善を検討しているそうです。

CI 側では、Vercel、Buildkite、Azure Pipelines、TeamCity への trusted publishing 対応を 2 月 28 日より前に目指しているそうです。使っている CI が今は未対応でも、期日までに変わる可能性があります。

困っている流れがあれば、期日の前に議論のページへ書いてほしいとも書かれています。

## 出典

- [npm to end direct publishing with bypass-2FA tokens（GitHub Changelog、2026-12-14）](https://blog.github.com/changelog/2026-12-14-npm-ending-bypass-2fa-direct-publishing-feb-28-2027-whats-next-ga/)
- [Trusted publishing for npm packages（npm Docs）](https://docs.npmjs.com/trusted-publishers)
- [Staged publishing for npm packages（npm Docs）](https://docs.npmjs.com/staged-publishing)
- [Ending bypass-2FA direct publishing (Feb 28, 2027) & what's next for npm（GitHub Community）](https://github.com/orgs/community/discussions/215216)
