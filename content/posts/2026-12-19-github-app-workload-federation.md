---
title: "GitHub App の秘密鍵を Actions secrets に置かずに済ませる方法（OIDC で認証する workload federation）"
date: 2026-12-19T08:32:11+09:00
slug: "2026-12-19-github-app-workload-federation"
categories: ["新機能"]
tags: ["GitHub Actions", "GitHub Apps"]
---
ワークフローから他のリポジトリを触るために GitHub App を使っていると、App の秘密鍵を Actions secrets に入れることになります。2026 年 12 月 18 日、この鍵を置かずに済む workload federation が public preview になりました。ワークフローが発行する OIDC トークンを、App の認証情報として GitHub に信頼させる仕組みです。

## 流れ

[ドキュメント](https://docs.github.com/actions/how-tos/secure-your-work/security-harden-deployments/workload-federation-in-github-apps)によると、これまでは、秘密鍵で署名した JWT を installation access token と交換していました。新しい方式では、JWT の代わりに OIDC トークンを送ります。

```mermaid
sequenceDiagram
    participant W as ワークフロー
    participant O as Actions の OIDC
    participant G as GitHub API
    W->>O: OIDC トークンを要求
    O-->>W: トークン
    W->>G: トークンと client ID を送る
    Note over G: App の policy と claim を照合
    G-->>W: installation access token
```

Actions 側に残るのは App の client ID だけで、これは secret ではなく `vars` に置く例になっています。

## policy で決めること

policy は App の設定画面の Credentials → Workload federation で作ります。[policy 作成のドキュメント](https://docs.github.com/apps/creating-github-apps/registering-a-github-app/creating-a-workload-federation-policy-for-a-github-app)から、押さえておきたい点です。

- 1 つの policy が信頼するのは、1 リポジトリ・1 ワークフローファイル・1 ブランチの組み合わせだけです。App あたり最大 10 個です。
- ワークフローファイルは `workflow_ref` claim と照合されます。これは呼び出し元のトップレベルのワークフローなので、再利用可能ワークフローを指定して、それを呼ぶ全部を許可することはできません。呼び出し元ごとに policy が要ります。
- トリガーイベント（`event_name`）は「All events」か「Selected events」を選べます。後者が推奨です。
- `environment` や `actor` などの claim を追加できます。ドキュメントは、複数の claim を 1 つにまとめた `sub` ではなく、個別の claim を使うよう勧めています。
- audience は編集できません。

安全面でいちばん気になったのは、ブランチを絞ってもイベントは絞れない点です。ドキュメントは、ブランチだけでは `pull_request_target`、`issue_comment`、`workflow_run` を除外できないと書いています。書き込み権限のないユーザーでもこれらのイベントを起こせて、その run が信頼済みブランチに一致することがあるそうです。`push` や `workflow_dispatch` など、実際に使うイベントだけを選んでください。

そのほかの対策として、次のものが挙がっています。

- 信頼するワークフローを最小にする
- 信頼するブランチに ruleset でレビュー必須と force push 禁止をかける
- 権限の違うワークフローには別の App を使う
- アクションをコミットで固定する

重要な App には `environment` claim を policy に入れ、その environment に承認者などの保護ルールを付ける案もあります。この場合、ジョブごとに誰かが承認しないと App として動けません。

権限の絞り込みは policy ではできません。ワークフローの `permissions:` が効くのも `GITHUB_TOKEN` だけです。一致した run は、App の installation が持つ権限をすべて要求できます。絞るのは、トークンを取るステップの `permission-*` 入力です。

## 既存ワークフローの書き換え

`actions/create-github-app-token` は、秘密鍵を渡さないと自動で OIDC を使います。

```yaml
jobs:
  my-job:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      id-token: write
    steps:
      - id: app-token
        uses: actions/create-github-app-token@v3
        with:
          client-id: ${{ vars.APP_CLIENT_ID }}
          permission-contents: read
```

変えるのは次の点です。

- アクションを v3 にして、`client-id` だけを渡します。`private-key` と `app-id` は外します。
- `permissions` に `id-token: write` を足します。ジョブに `permissions` を書くと、書いていない権限は `none` になります。元々 `contents: read` などが必要なら、それも書き直してください。
- 必要な権限だけ `permission-contents: read` のように指定します。この行は、上で書いた権限の話に対する私の追記です。

アクションを使わず REST API を直接呼ぶこともできます。audience を `$GITHUB_SERVER_URL/login/oauth` にして OIDC トークンを取り、それを bearer token にして、`client_id` クエリパラメータを毎回付けます。

全ワークフローの移行が終わったら、秘密鍵の secret を削除します。他で使っていなければ、App 側の鍵も消せます。ただし App の最後の 1 本の鍵は消せません。ドキュメントによると、GitHub が保存しているのは公開鍵だけです。手元の秘密鍵のコピーを全部破棄すれば、その鍵では認証できなくなります。

## 導入判断に効く制約

- 対象は、組織が所有する private な App（「Only on this account」にだけインストールできるもの）だけです。
- 信頼できるのは同じ組織のワークフローだけで、issuer も今は GitHub Actions だけです。[changelog](https://blog.github.com/changelog/2026-12-18-github-apps-now-trust-actions-workflows-as-credentials/) は、柔軟な policy と issuer の追加を今後の予定としています。
- OIDC で呼べる REST エンドポイントは限られていて、それ以外は従来どおり JWT が必要です。ドキュメントは、ほとんどのワークフローは installation access token を作れれば足りると書いています。私が取得した本文には対応エンドポイントの一覧が含まれていなかったので、App 自身として他のエンドポイントを呼んでいる場合は、ドキュメントで一覧を確認してください。
- policy を持つ App は、公開に変更することも、所有者の移譲もできません。先に policy を削除します。
- preview なので、仕様が変わる可能性があります。

外部の組織や常駐サービスから同じ App を使っているなら、鍵はどこかに残ります。組織内で Actions だけが使う App から始めるのが現実的だと思います。ドキュメントも、低リスクなワークフロー 1 本で試してから広げるよう勧めています。私は公式ドキュメントを読んだだけで、実際の組織では動かしていません。

## 出典

- [GitHub Apps now trust Actions workflows as credentials（GitHub Changelog, 2026-12-18）](https://blog.github.com/changelog/2026-12-18-github-apps-now-trust-actions-workflows-as-credentials/)
- [Creating a workload federation policy for a GitHub App（GitHub Docs）](https://docs.github.com/apps/creating-github-apps/registering-a-github-app/creating-a-workload-federation-policy-for-a-github-app)
- [Configuring workload federation for GitHub Apps（GitHub Docs）](https://docs.github.com/actions/how-tos/secure-your-work/security-harden-deployments/workload-federation-in-github-apps)
