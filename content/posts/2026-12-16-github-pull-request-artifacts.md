---
title: "GitHub の PR に Artifacts タブが付いた。公開のしかたと制約"
date: 2026-12-16T08:06:22+09:00
slug: "2026-12-16-github-pull-request-artifacts"
categories: ["新機能"]
tags: ["GitHub", "GitHub Actions", "MCP"]
---
2026-12-15 から、GitHub の PR に「Artifacts」というタブが加わりました。[public preview](https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/) です。ベンチマークの結果やスクリーンショット、エージェントの調査メモを、コメント欄ではなく PR 専用の置き場に載せるための機能です。changelog、ドキュメント、サンプルリポジトリを読んでまとめます。手元で動かしてはいないので、動作は資料に書いてある範囲です。

## 何が載せられるか

artifact は PR に添付する Markdown か HTML の文書です。Markdown には画像や動画を添付できます。HTML は対話的に操作できるレポートにできると changelog にあります。公開するのは人でもアプリでもワークフローでもエージェントでもかまいません。

changelog の例は、before/after のスクリーンショット比較、性能分析、アーキテクチャ図、変更の概要をまとめたコードツアー、Copilot code review の要約です。Copilot の要約は、レビューを依頼するか ruleset で自動レビューを設定しておくと、自動で artifact になります([サンプルリポジトリ](https://github.com/github/pr-artifacts-getting-started))。

## 有効にして公開する

有効化はアカウントごとで、Feature Preview タブの「Pull Request Artifacts」をオンにします。オンにしただけでレポートができるわけではなく、PR に載るのは誰かが公開したものだけです([How-to](https://docs.github.com/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request))。

公開の入口は 3 つあります。

- REST API の `PUT /repos/{owner}/{repo}/pulls/{pull_number}/artifacts/{name}`
- GitHub CLI の拡張 `gh-pr-artifact`
- GitHub MCP Server に接続したエージェント

CLI はこうです。

```sh
gh extension install github/gh-pr-artifact
```

```sh
gh pr-artifact publish PULL-REQUEST-URL \
  --name ui-walkthrough --body-file report.md \
  --attach ./screenshots/before.png \
  --attach ./screenshots/after.png
```

[リファレンス](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts)にある引数は次のとおりです。

| 引数 | 意味 |
| --- | --- |
| `--name` | 作成または更新する artifact の名前 |
| `--body-file` | Markdown のレポート |
| `--attach` | レポートが参照する画像や動画。1 ファイルごとに指定 |
| `--commit` | 紐付けるコミットの完全な ID |
| HTML ファイル(位置引数) | HTML のレポートとして公開 |

MCP Server は v2.3.0 以降が必要で、`pull_request_artifacts` という feature が既定でオフです。Insiders モードでもオフです。ローカルのサーバーなら `--features=pull_request_artifacts` を付けるか、環境変数 `GITHUB_FEATURES` にその値を入れます。read-only モードでは artifact を読むツールだけが出ます。feature を有効にしても、リポジトリへの権限は増えません。

エージェントへの頼み方の例もドキュメントにあります。PR の URL を渡し、「before/after のスクリーンショットを撮り、"UI walkthrough" という名前の Markdown artifact として公開して」と頼む形です。

## 同名の更新と、コミットとの紐付け

同じ名前で公開すると、別の artifact は増えず、既存のものが更新されます。push のたびに同じ名前で公開し直せば、タブの中身は最新になります。

紐付くコミットは、`gh-pr-artifact` の既定では PR のそのときの head です。古いコミットについての証拠を載せるときだけ `--commit` を使います。履歴が残るのかどうかは、読んだ資料には書かれていません。過去の結果を残したいなら、実際に試してから決めたほうがいいです。

ドキュメントは、artifact を信じる前に、紐付いたコミットと中身を確認するよう書いています。エージェントが公開したものなら、実際に何を確認したのか、どのコミットを評価したのかも見るように、とのことです。見栄えのいい HTML ほど、確認が済んだものに見えます。だから私は、コミットの表示を最初に見るようにします。

公開には PR への書き込み権限が要ります。サンプルリポジトリは、公開の条件として「リポジトリで artifacts が使えること」と「PR への書き込み権限」を挙げています。fork からの PR のトークンで公開できるかは、資料に出てきませんでした。また、対象は github.com の public preview で、仕様は変わりえます。GitHub Enterprise Server での扱いも書かれていません。

## サンプルの recipes

サンプルリポジトリの `recipes/assessment.mjs` は、ブランチの状態、変更の内容、レビューで見てほしい点を短い Markdown にします。どのリポジトリでも動くとのことです。`recipes/visual-diff.mjs` は、before/after のスライダーやブラウザチェックを含む HTML を作ります。こちらは Web アプリ向けです。どちらも、検査した head に対して公開し、生成中に PR が閉じたり base や head が変わったりしたら公開を拒否します。自作のスクリプトでも、この条件は取り入れたいところです。

Actions からは、サンプルの `publish-example-visual-diff.yml` が参考になります。GitHub ホストのランナーに Playwright を入れ、ワークフローのトークンで公開するものです。私はこのファイルの中身まで読んでいません。

## Go の PR に載せるなら

ここは資料にない、私の案です。Go のサービスなら、`go test -bench` の before/after を `benchstat` にかけた結果を Markdown の表にして `benchmark` という名前で公開すれば、push のたびに更新できます。本文には測ったコミットの ID も書いておくと、artifact 側の紐付けとずれたときに気づけます。API の変更なら、OpenAPI や proto の差分を要約したものがよさそうです。

## 残った疑問

HTML artifact がどう表示されるのか、スクリプトが動くのか、隔離はされるのかは、読んだ資料から分かりませんでした。外部の人の PR に載った HTML を開く場面があるなら、使う前に確かめておきたい点です。

## 出典

- [Pull request artifacts are now in public preview(GitHub Changelog)](https://blog.github.com/changelog/2026-12-15-pull-request-artifacts-public-preview/)
- [Adding artifacts to a pull request(GitHub Docs)](https://docs.github.com/pull-requests/how-tos/review-pull-requests/adding-artifacts-to-a-pull-request)
- [Pull request artifacts(GitHub Docs リファレンス)](https://docs.github.com/en/pull-requests/reference/pull-request-artifacts)
- [github/pr-artifacts-getting-started](https://github.com/github/pr-artifacts-getting-started)
