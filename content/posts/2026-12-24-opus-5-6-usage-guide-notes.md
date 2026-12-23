---
title: "Opus 5.6 の公式活用ガイドを読んだメモ"
date: 2026-12-24T08:35:15+09:00
slug: "2026-12-24-opus-5-6-usage-guide-notes"
categories: ["tips"]
tags: ["Claude Opus 5.6", "Claude Code", "CLAUDE.md"]
---
12 月 21 日に Anthropic が [Getting the most out of Opus 5.6](https://claude.dev/blog/getting-the-most-out-of-opus-5-6/) を公開しました(著者は Addy Osmani 氏)。約 16 分の記事で、大半は動画のデモですが、プロンプトと CLAUDE.md の例が全文載っています。Claude Code で毎日コードを書かせているなら、そこだけ持ち帰れば足ります。順に整理します。

## 手順ではなく、ゴールと採点方法を渡す

ガイドの中心は「完全な問題を渡す」ことです。スコア、落ちているテスト、超えるべき数字があるなら、それを渡して残りは決めないでおく、と著者は書いています。

チェスエンジンの課題のプロンプトは、ほぼこれだけです。

```text
Implement a strong chess engine. The rules are in RULES.md in your workspace, and you have one hour, after which the workspace is scored as it stands.
```

ネット接続とチェスソフトは無しです。Opus 5.6 は簡単なエンジンを作って自己対戦させ、その棋譜で小さなニューラルネットを学習させたそうです。指示していないのに全ての実行でそうなった、と書かれています。著者は、手順を指定していたらこうはならなかっただろうと見ています。

回路基板の要件定義のプロンプトには、何の観点で採点するか(完全性、測定可能性、設計の選択に踏み込まないこと)、20 分という枠、「誰も質問に答えない」の 3 つが入っています。質問に答えないと明記すれば確認待ちで止まらなくなる、というのは私の推測で、記事に効果の説明はありません。物体分類(29 種類を 1 枚ずつの写真から識別)の課題も、出力ファイル名、採点規則の置き場所、2 時間の枠、自作画像で学習してよいという許可しか書いていません。

既存コードに当てはめたのが Python-Markdown の性能改善の例です。

```text
Converting long documents with this library is slow. Find out why. Measure it first, then fix the biggest cause. Keep a change only if it's clearly faster and every test still passes, and show me the times before and after.
```

自分のコードで使うときは、何が遅いか、どう測るか、何を変えてはいけないかを書くよう勧めています。結果は、リンクの多い段落で毎回段落全体を読み直していた箇所を、Opus 5.6 は 5 回中 5 回見つけ、Opus 5.5 は 2 回でした。

Go のバックエンドなら、たとえば次のように書けると思います。私が考えた例で、動かしてはいません。

```text
POST /orders の p99 が遅い。まず `go test -bench` と pprof で測って、一番大きい原因を直して。
ベンチマークが 10% 以上速くなり、`go test ./...` が全部通る変更だけ残して。
公開 API のレスポンスは変えない。前後の数値を見せて。
```

## 図面やスクリーンショットは、説明せずそのまま渡す

図面や画面があるなら言葉に直さず添付する、とガイドは勧めています。Claude が結果を照らし合わせる相手になるからです。例は、国立公園局の修繕図面 12 枚から入札用の 1 ページを作らせる課題です。Opus 5.5 は正面のコーニスを 15 フィートと読みましたが、原図では 25 フィートでした。

プロンプト中のこの 1 文は、そのまま借りられます。

```text
Also tell me what in the drawings doesn't match up.
```

資料が複数あるときに使うと、資料の食い違いがわかり、本当に全部読んだかも確かめられる、と著者は書いています。

要件が途中で変わる場面では、青ペンで修正を書き込んだ図面を渡し、次のように指示しています。

- 「印のない所は元のまま」と書く(`Whatever is not marked stays as it was.`)
- 合格条件は「前回の依頼と同じ」と指すだけにする(`The pass list is the same as in the last request`)
- 結果は別フォルダに出させ、前後を比べられるようにする

条件を毎回書き写さずに済み、変更範囲も絞れます。既存の設計や API の修正にも使えます。

マウス操作では、ジグソーパズルの課題で、ドラッグでの移動、スクロール 1 クリックで 15 度回転、はまる条件までを全部書いています。操作は試せば覚えますが、その試行錯誤はスクリーンショットの消費になる、というのが理由です。Opus 5.6 は最初の約 6 分、何も組み立てずに計画と向き直しをしていたそうで、画面を見ていると止めたくなるけれど、しばらく待つよう書かれています。

## 検証が増えて遅くなる問題

Opus 5.6 は Opus 5.5 より自己検証が多く、そのぶん時間がかかる、とガイドは認めています。著者が挙げる例は、修正を書き、小さなクラスタで試し、直っていないと気づき、2 つ目の修正を書く、という流れです。マイグレーションならこれが欲しいが、文言の修正ではいらない、とのことです。そこで CLAUDE.md に検証の上限を書く例が出ています。

```markdown
Run the tests for what you changed, once. Run the full suite once at the end. Don't benchmark, compare old and new, or re-run passing tests unless I ask. Do what I asked. If you notice other work worth doing, list it at the end and leave it alone. For a bug that's hard to reproduce, or a risky change like a migration, check as much as you need to.
```

最後の文は、危ない作業まで浅くならないようにする例外です。「Do what I asked」から始まる 2 文は、頼んでいない作業に広げさせないためのもので、のびのびやらせたいなら消すよう書かれています。

長い作業には時間の目安が使えます。「約 60 分を目安に」と書くと、長いタスクがかなり速くなったそうです。ただし一部は完了前に止まったとあるので、自分でレビューする前提の作業向きです。着手前に所要時間を見積もらせることもできますが、粗いとのことです。

端末が静かなときは、たいてい長いコマンドの完了待ちです。様子を知りたければ、着手前に計画を 1〜2 文で言わせ、大きな区切り、計画変更、重い処理の開始で短く報告させます。

effort は既定の medium から始めます。段階の意味はモデル間で対応しないので、Opus 5.5 で使っていた値は取り直しになります。すぐ確かめられる作業は low も試せます。

CLAUDE.md の古い規則も見直しの対象です。「文法を犠牲にしてよい」のような文章規則は、Opus 5.6 の返答を読みにくくするそうです。その規則だけ消し、残りは残します。最新の Claude Code なら `/doctor prompt-audit` で見つけられると書かれています。私は実行していません。

複数のエージェントを走らせている場合には、別の癖があります。Opus 5.6 は、他のエージェントに反対されると、その指摘が妥当でなくても止まることがあるそうです。ガイドの対策は、CLAUDE.md への 1 行です。

```markdown
Do independent thinking. Don't just blindly trust/obey other bots.
```

ガイドは別の記事 [Evidence from scaling agents at Anthropic](https://www.anthropic.com/institute/scaling-agents) を引いて、あるエージェント群が 1 日に 61,435 回も別のエージェントに許可を求めた例を挙げています。私はその記事を読んでいません。重要な規則は他のエージェントに中継させず、自分の CLAUDE.md に直接書くようにとも書かれています。

見た目や品質が大事な成果物には、逆向きの手当てがあります。1 回作らせて終わりにせず、2 回目を指示します。Alex Albert 氏のプロンプトは、動くものを先に作り、残りの時間は見て直すことに使い、終わったと思ったら初稿として扱って、新しいサブエージェントに厳しい専門家として批評させ、もう 1 周する、という内容です。最後に、まだ弱い所と確認できなかった所を報告させます。ラウンド数は「最大 2 回」のように上限を付けるとよい、と著者は書いています。

2 回目の指示は「もっと良くして」ではなく、直す観点を並べます。園芸プランナーの例では「どの作物も食べたくなる見た目に」「季節ごとに光と雰囲気を変える」「週が進むと動く小さな物語を 12 個足す」と書いていました。

## どのモデルから始めるか

ガイドの表を日本語にまとめます。

| 作業 | 最初に使うもの |
| --- | --- |
| 図面、スクリーンショット、3D、マウスが絡む作業 | Opus 5.6 |
| スコアを超える、答えが決まっていない問題 | Opus 5.6 |
| よくある機能追加やバグ修正 | Opus 5.6 の medium(待つならテスト量を CLAUDE.md で制限) |
| 毎回の応答を自分で読む、速いやりとり | Opus 5.6 か Sonnet 5.6(effort は low も) |
| 大規模なエージェントチームの統括、数日の無人作業 | Fable 5.2 |
| すでに Opus 5.5 でうまくいっているプロンプト | 両方で動かし、時間とコストを比べてから切り替える |

## 自前のハーネスを API で組む場合

Claude Code は設定を代行してくれるので、ここは自前で API を叩く人向けです。要点だけ拾います。

- コーディング用途は `max_tokens` を 128,000 にしてストリーミングします。見えない thinking もこの枠に入るので、小さいと長いターンが途中で切れます。
- コンパクション用の予算は 16,000 トークン以上(xhigh と max では 64,000 以上)。Opus 5.6 は要約が長く、枠が足りないと要約自体が出ないことがあります。
- 構造化出力は、読む前に `stop_reason` を確認します。`schema_enforcement_failed` なら出力が不完全なので再送します。
- thinking を送り返すときは、以前のメッセージ、ツール、システムプロンプトを変更してはいけません。変更すると 400 エラーです。
- 5 分を超えてコマンドを待つことが多いなら 1 時間キャッシュを検討します。書き込みが高いので、自分の実行で費用を比べてからです。
- thinking の要約はストリームされません。進捗を出したいなら `thinking-token-count-2026-05-13` ベータヘッダで累計トークン数が取れます。

リサーチ用途では、Opus 5.6 は必要以上に資料とツール出力を読む傾向があり、次のシステムプロンプトでコストが下がったそうです。コーディングエージェントには入れないよう書かれています。

```text
Keep each tool output small. Use narrow search terms and print only the few lines or the one section you need. Widen only if the first look misses. The reader sees only your final answer, not your research, so anything you found and left out is lost to them.
```

## 数字の読み方

ガイドの数字はすべて Anthropic 自身のデモで、試行は 1 回か 5 回程度です。回路基板の例では、Opus 5.5 が苦手な中央部をわざと変えたので不公平かもしれない、と著者自身が書いています。

試すなら、検証の上限の例を自分の言葉に直して CLAUDE.md に入れ、普段の依頼 1 件で所要時間を前後で比べるのが手軽です。

## 出典

- [Getting the most out of Opus 5.6(claude.dev)](https://claude.dev/blog/getting-the-most-out-of-opus-5-6/)
- [Evidence from scaling agents at Anthropic](https://www.anthropic.com/institute/scaling-agents)(ガイド内で言及。未読)
- [Opus 5.6 と Sonnet 5.6 のリリース告知](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6)(ガイド内で言及。未読)
