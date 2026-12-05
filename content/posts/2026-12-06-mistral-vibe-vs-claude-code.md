---
title: "Mistral Vibe は Claude Code の代わりになるか"
date: 2026-12-06T07:32:30+09:00
slug: "2026-12-06-mistral-vibe-vs-claude-code"
categories: ["トレンド"]
tags: ["Mistral Vibe", "Claude Code"]
---
Mistral が Le Chat を Vibe に改名し、Hacker News で話題になっていました。もともとコーディングエージェントの CLI が Vibe という名前で、そこにチャットアプリが同じ名前で合流した形です。自分のハーネスや cron からモデルを呼んでいる人は、12 月 1 日の課金の変更に注意が要ります。この記事ではその点と、使った人の感想を中心にまとめます。

## 製品の中身は、読み飛ばしてよいくらい普通

[公式ページ](https://mistral.ai/products/vibe/)に書かれているのは、CLI、VS Code や JetBrains などのエディタ連携、リモートで走らせたタスクを CLI に引き継ぐ機能、MCP 対応です。デスクトップ版は macOS と Windows で、Linux は "Coming soon" のままです。Pro は月 14.99 ドルです。

タイトルの「chonky codebases（巨大なコードベース）向け」を裏付ける数字は、ページにありません。コンテキスト長も、大きなリポジトリでの計測もなく、あるのは「サービスや API をまたいで推論する」「依存関係を更新する」という用途の説明だけです。デモも、SSRF の調査から修正 PR までを 1 本通したものでした。スレッドにも「大きいコードベースだと何が良くなるのかわからない」という声がありました。

## 使った人の感想

[スレッド](https://news.ycombinator.com/item?id=50774578)で具体的だったのは、1 週間ほど Claude の代わりに使った Joeri さんです。VS Code 拡張で、Claude Code と同じタスクを投げたそうです。

- Mistral のモデルも、Mistral がホストする GLM や DeepSeek も、品質はだいたい同じで、ほとんどのタスクで Opus より下だった。
- ハーネスは素朴。自動承認の smart approve は、明らかに安全なツール呼び出しにも許可を求めてきた。plan モードがなく、サブエージェントもあまり使わないので、大きなタスクは遅かった。
- 一方、Claude が書いたものを Vibe にレビューさせると、Claude の自己レビューでは出なかった改善が出た。
- 利用上限には一度も近づかなかった。

Joeri さんは、Claude のほうが同等以上だとしたうえで、米国製クラウドを減らしたいので契約は続けると書いています。別のコメントにも、Claude や ChatGPT が詰まったときに呼ぶ第二のサブスクとしては安くて良い、というものがありました。

私は、ここから Claude Code の置き換えを考えるより、別系統のモデルを一人足すくらいが現実的だと思います。作ったモデルと違うモデルに見せるほうが、見落としが出やすいという話です。Go のコードでそれが効くかは、私は試していません。

## 12 月 1 日からの課金の変更

スレッドには「Mistral が最近サードパーティ製ハーネスの利用を止めた」というコメントがあり、解約するという人もいました。ただ、[Mistral のドキュメント](https://docs.mistral.ai/admin/billing-usage/subscriptions)を読むと、止めたのではなく、どの枠に計上するかが変わったようです。

Pro、Education、Team には月間の利用枠が 2 種類あります。Vibe と Studio で使う枠と、API で使う枠です。Mistral 以外の製品（サードパーティのコーディングツールやハーネス）経由の利用は、API 枠に数えられます。Free は Vibe と Studio の枠だけです。適用の日付は、通知メールを貼った [HN の投稿](https://news.ycombinator.com/item?id=50624055)に、次の請求サイクルである 2026 年 12 月 1 日からと書かれていました。投稿者はスクリーンショットで貼っていて、私はメール本体を見ていません。

| 使い方 | 計上される枠 |
| --- | --- |
| Vibe の CLI・アプリ・拡張 | Vibe と Studio の枠 |
| 自作ハーネスなど Mistral 以外の製品 | API 枠 |

枠を使い切ったあとは、従量課金（前払いのクレジット）を有効にしていれば、そこから引かれます。有効にしていなければ、次の請求期間まで止まることがあります。API 枠の大きさは、公式の文書では見つけられませんでした。SNS には Vibe 枠の 10 分の 1 という数字も出ていましたが、一次情報に当たれていません。cron などから使うなら、サブスクの枠で足りる前提では始めず、従量課金を見込んで見積もっておくほうが安全です。

## EU データ主権の訴えは、契約形態ごとに読む

Joeri さんはモデルが「ヨーロッパのサーバー」で動くと書いていますが、同じスレッドで steinwinde さんが、Google Cloud 上の処理や DPA への米国の追加を理由に疑問を出していました。

[Open Terms Archive](https://opentermsarchive.org/en/memos/mistral-operates-usa-no-notification/)は、Mistral が 2025 年 2 月 10 日に DPA の処理場所をアイルランドだけから米国を含むものへ変えたと記録しています。同時に、通知の条件も、サブプロセッサの「変更」から「追加・置換」に狭まったそうです。Mistral 自身の[リージョン推論の告知](https://mistral.ai/news/regional-inference-open-models-new-compute/)にも、推論は選んだリージョンで行うが、Trust Center に載るサブプロセッサへの限定的な移転は域外で起こりうる、とあります。欧州か米国かを選べるエンドポイントは、この告知で一般提供になりました。

Trust Center のサブプロセッサ一覧は私は読んでいません。Vibe のチャットやコーディングエージェントが、このリージョン指定の対象になるかも、公式ページからはわかりませんでした。データの置き場所で選ぶなら、使う契約の DPA と一覧を自分で読むことになります。

## 出典

- [Mistral Vibe 公式ページ](https://mistral.ai/products/vibe/)
- [Hacker News: Mistral Vibe のスレッド](https://news.ycombinator.com/item?id=50774578)
- [Mistral ドキュメント: Subscription](https://docs.mistral.ai/admin/billing-usage/subscriptions)
- [Hacker News: 12 月 1 日の課金変更の通知メール（スクリーンショット）](https://news.ycombinator.com/item?id=50624055)
- [Open Terms Archive: Mistral の DPA への米国追加](https://opentermsarchive.org/en/memos/mistral-operates-usa-no-notification/)
- [Mistral: リージョン推論と欧州インフラの告知](https://mistral.ai/news/regional-inference-open-models-new-compute/)
