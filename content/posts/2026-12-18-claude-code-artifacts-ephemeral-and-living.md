---
title: "Claude Code チームが Artifacts を作る前に聞いていること"
date: 2026-12-18T07:32:36+09:00
slug: "2026-12-18-claude-code-artifacts-ephemeral-and-living"
categories: ["tips"]
tags: ["Claude Code", "Artifacts"]
---
Claude Code チームが、自分たちの Artifacts の使い方を[記事](https://claude.com/resources/articles/how-the-claude-code-team-uses-artifacts)にまとめていました（12 月 16 日付）。Artifacts は、Claude Code のセッションの成果物を claude.ai 上の private な URL のウェブページとして公開する機能です。PR の説明ページくらいならすぐ作れますが、作ったページを来週も面倒を見るのかどうかは、作る時点では意外と決めにくいです。そこを彼らがどう決めているのか気になったので、[公式ドキュメント](https://code.claude.com/docs/en/artifacts)も合わせて読みました。

## 作る前の質問は一つ

チームは Claude に頼む前に「How long will this artifact remain relevant?」と自問するそうです。答えが短ければ、捨てる前提で作ります。続くなら、持ち主か更新の仕組みを決めます。

```mermaid
flowchart TD
    A["いつまで関係があるか"] --> B["その場限り"]
    A --> C["仕事が続く間ずっと"]
    B --> D["用が済んだら捨てる"]
    D --> E["プロンプトや形を残せないか見る"]
    C --> F["担当者を決める"]
    C --> G["connector か定期タスクで更新する"]
```

最初は短命のつもりで作ったものが、続くほうへ寄っていくこともあるそうです。記事では、同じ日に作った二つが挙がっています。プロジェクトのトラッカーは今も更新され、会議の準備資料はその会議以来一度も開かれていません。

## 短命な artifact

記事の例は三つです。

ロールアウトで時間がどこに使われているかを、棒の長さで見るタイムラインを作った人がいました。長い棒がいくつかあって仮説が浮かんだので、Claude に確かめさせたところ、仮説は誤りでした。このページが更新されたのはその一回だけです。

レビューに出す変更のまとまりを、文脈のない人向けに一から説明するページもあります。マージされたら捨てます。

作る前に選択肢が多い機能では、設計判断を一枚に並べてもらった例がありました。判断ごとに、説明、図、例、Claude の推奨と根拠が付きます。そのエンジニアは翌朝そこで選び、いくつかは Claude の推奨を覆して、実装に進みました。UX リサーチのチームは、こういう作りかけの成果物を「midput」と呼んでいるそうです。

## 捨てる前に残すもの

この設計判断のページは、形式が気に入られて skill として保存されました。次に同じ種類の作業をするときは、同じ形で出せます。

自由記述アンケートを探索するページは、最初はスナップショットでしたが、トピック一覧とフィルタが使えたので、翌日にはチームの恒久的な調査ツールに移されました。

どちらも、ページは捨てて、プロンプトか見せ方だけ持ち越しています。著者は、捨てる前にそこを確認するよう勧めています。Claude Code のドキュメントにも、繰り返す artifact のプロンプトは [skill](https://code.claude.com/docs/en/skills) にできるとあります。

## 続くほうを最新に保つ

記事が挙げる方法は四つです。

- 同じ URL で版を重ねる。更新を公開するたびに同じ URL の新しい版になります。新しいセッションから既存のものを更新することもできます。
- 閲覧のたびに connector を呼ぶ。既定では、公開した人ではなく閲覧者自身の connector が使われます。
- 保存データ。訪問をまたいで情報を残せます。閲覧者ごとか、チームで共有かを選べます。既定の上限は 100MB で、足りなければ別のバックエンドを connector 越しに出すよう勧めています。
- 定期タスク（旧 routine）で、公開済みの artifact を更新させる。持ち主のノート PC が閉じていても動くよう、クラウドで動かすのが勧めです。

ドキュメントには、使う前に知っておきたい制約がありました。一番効くのは、artifact がバックエンドを持たない 1 枚のページだという点です。ドキュメントは、バックエンドの要る社内ツールは自前でデプロイするよう書いています。

connector まわりは、次のとおりです。

- ページが呼べるのは claude.ai に登録した connector です。`.mcp.json` のサーバーは、ページを作る最中のデータ集めには使えても、公開後のページからは呼べません。
- 閲覧者が connector を接続していない、または許可を断ると、ライブの部分だけ空になります。組織の管理者が artifact の connector を切っている場合も同じです。
- ログインしていない閲覧者や組織外の閲覧者には、公開リンクでも connector は動きません。
- 必要なのは Claude Code v2.1.209 以降です。それより古いと、作ったときに集めたデータだけが載ります。

対応プランは、Claude Code のドキュメントでは Pro、Max、Ultra、Team、Enterprise です。定期タスクのほうは、プランや上限を書いた routines のドキュメントを私は読んでいません。当てにする前に、そちらで確かめてください。

## Go のバックエンドと cron のエージェントに当てはめる

記事が示すプロンプトは短いものです。

```text
Make an artifact that shows [what you want to see].
```

```text
Make an artifact my team can use daily. Pull live data from [connector], and show when the data was last refreshed.
```

ここからは私の案です。

- レビュー用の説明資料は短命型です。「この PR の変更を、背景を知らない人向けに注釈付き diff で説明するページを作って」と頼みます。ドキュメントにも、注釈付き diff で PR を案内する例があります。
- 自分宛のレビュー待ち一覧は継続型です。記事の例では、待っている変更の前後の状態を並べたページを、定期タスクで更新していました。GitHub の connector を名指しして、最終更新時刻を出すよう頼む形になると思います。
- cron で動かすジョブの稼働状況の画面も継続型ですが、ページにバックエンドはないので、状況を返す connector が先に要ります。これは記事の書き方からの推測で、試してはいません。

## 出典

- [How the Claude Code team uses Artifacts](https://claude.com/resources/articles/how-the-claude-code-team-uses-artifacts)
- [Share session output as artifacts - Claude Code Docs](https://code.claude.com/docs/en/artifacts)
