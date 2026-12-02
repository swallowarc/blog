---
title: "GitHub Actions の pull_request_target が公開リポジトリで既定ブロックになった件"
date: 2026-12-03T08:32:10+09:00
slug: "2026-12-03-pull-request-target-blocked-by-default"
categories: ["新機能"]
tags: ["GitHub Actions", "pull_request_target"]
---
12 月 2 日から、GitHub Actions は影響を受ける公開リポジトリで `pull_request_target` のワークフローを既定でブロックしています。ラベル付けやトリアージをこのイベントで回している OSS があれば、昨日から動いていない可能性があります。

まず自分のリポジトリが対象かどうかですが、Settings の Actions → Policies にある Policy insights を見るのが確実です。ブロックされた実行、またはブロックされるはずだった実行が一覧で出ます。資料の間で対象範囲の書き方が違い、[11 月 2 日の告知](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/)は「すべての公開リポジトリ」、[公式ドキュメント](https://docs.github.com/actions/reference/security/securely-using-pull_request_target)は「一般提供前から既定ポリシーを使っていた、影響を受けるリポジトリ」、[12 月 2 日の告知](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/)は単に「affected」です。条件の厳密なところは私には確定できませんでした。対象は Free、Team、Enterprise Cloud の公開リポジトリで、プライベートとインターナルは対象外です。自分で設定済みのイベントポリシーがあれば、そちらが優先されます。

## 仕組み

Actions のイベントポリシー（workflow execution protections）に、`pull_request_target` をブロックする既定ポリシーが入っていました。これまでは evaluate モードで、実行は止めずに「止めていたらどうなるか」だけを Policy insights に記録していました。12 月 2 日からは enforce、つまり実際にブロックする状態です。11 月には 2 回、2 時間ずつの予行（brownout）もありました。

## なぜブロックするのか

`pull_request_target` は、ワークフローをフォーク側ではなくベースリポジトリの既定ブランチから読み、シークレットと書き込み権限付きの `GITHUB_TOKEN` を渡します。フォークのコードを実行しなければ安全です。ところが、シークレット付きでフォークのコードをテストしたくなり、次のように書く例が多いとドキュメントは説明しています。

```yaml
on:
  pull_request_target:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          ref: ${{ github.event.pull_request.head.sha }}
      - run: make test
```

ドキュメントにも「INSECURE」の例として載っています。`make test` が読む Makefile はフォークの作者が書いたものなので、ベースリポジトリのシークレット付きで悪意のあるコマンドが動きます。pwn request と呼ばれる手口で、複数のサプライチェーン侵害の原因になってきたそうです。

## ブロックされたときの判断

ドキュメントが挙げる選択肢は、`pull_request` に変える、明示的に許可する、ブロックのままにする、の三つです。`pull_request` はフォークの PR では読み取り専用トークンでシークレットなしに動くので、シークレット不要のテストやビルドはこちらで足ります。許可する場合のポリシーはワークフローファイル単位に絞れます。

```mermaid
flowchart TD
    A["ブロックされたワークフロー"] --> B{"シークレットは必要か"}
    B -->|"不要"| C["pull_request に変える"]
    B -->|"必要"| D{"フォークのコードを実行するか"}
    D -->|"実行する"| E["構成を分ける、または許可しない"]
    D -->|"データとして見るだけ"| F["ポリシーで許可し、権限を最小にする"]
```

ラベル付けやコメント投稿のように PR の中身を実行しない自動化は、F に当たると私は思います。ただし許可したあとも、トークンの権限と使うシークレットは最小にするようドキュメントは求めています。

## 許可したあとに残る二つの壁

一つは `actions/checkout` の `allow-unsafe-pr-checkout` です。`pull_request_target` でフォークの PR の head を checkout するには、この入力を `true` にする必要があります。イベントポリシーとは別の保護で、名前はレビューや静的解析で目に付くようにわざと物々しくしてあるそうです。ただし `git fetch` や `gh pr checkout` で取ってくるコードはこの保護の対象外です。

もう一つはキャッシュです。`pull_request_target` のワークフローは既定ブランチのスコープのキャッシュを読めますが、書けません。保存しようとしても失敗せず警告になるだけなので、許可し直したあとにキャッシュが効かなくなったら、これが原因かもしれません。キャッシュの作成は `push` など信頼できるトリガーのワークフローで行うのが公式の案内です。

## 出典

- [pull_request_target enforcement begins December 2（GitHub Changelog、2026-12-02）](https://blog.github.com/changelog/2026-12-02-github-actions-will-block-pull-request-target-by-default-in-affected-public-repo/)
- [pull_request_target blocked by default December 2（GitHub Changelog、2026-11-02）](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2/)
- [Securely using pull_request_target（GitHub Docs）](https://docs.github.com/actions/reference/security/securely-using-pull_request_target)
- [Governing execution of GitHub Actions workflows（GitHub Docs）](https://docs.github.com/actions/how-tos/administer/control-workflow-execution)
