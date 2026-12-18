---
title: "新モデルの effort 設定を自分のタスクで測り直す: 6 チームの eval の作り方"
date: 2026-12-19T07:32:38+09:00
slug: "2026-12-19-evaluate-new-models-four-practices"
categories: ["tips"]
tags: ["Claude", "eval"]
---
Optiver というトレーディング会社が、新入社員向けの 88 問の試験を Claude に解かせました。結果は、新しい Opus 5.5 の medium が 75.7%、一つ前の Opus 5 の extra-high が 75.0% で、Opus 5.5 のほうが出力トークンが 53% 少なかったそうです。Anthropic が公開した[6 チームの eval の実践をまとめた記事](https://claude.com/resources/articles/how-teams-evaluate-new-models)に出てくる数字です。モデルを新しくして effort を据え置くと、こういう差は見えません。この記事を読んで、新モデルが出たときの測り方を整理しました。

## ベンチマークの差では選べなくなってきた

記事は、SWE-bench Pro の一部で Opus 5.5 が 89.9%、Fable 5.2 が 93% を解いていると紹介しています。上位モデルは多くのベンチマークで飽和していて、小さな差は[インフラのノイズ](https://www.anthropic.com/engineering/infrastructure-noise)で生まれることもある、と著者は書いています。ここから先は、6 チーム（Optiver、Rogo、Deloitte、Walleye Capital、Factory、Box）が自分の仕事でどう測っているかの話です。

## 評価の入力と合格基準は、実作業から持ってくる

Rogo は金融の調査タスク 928 問を、金融の専門家に書かせています。採点基準は計 15,656 個で、1 問あたり平均 17 個の重み付き基準があります。見るのは最終的な数字だけでなく、調査の進め方や分析の厳密さです。Rogo の Alex Wang 氏は「きれいな導出つきの間違いは 1 分で直せるが、導出のない正解は信用できず使えない」と話しています。

Walleye Capital は、研究者が普段使っているのと同じ環境で評価します。実際のコードのチェックアウトと、実際の市場データをエージェントに触らせます。公開ベンチマークは自社のデータ・コード・規約を使わないからです。

Go のバックエンドを書いている人なら、エージェントに任せて手直しが必要だった PR を 5〜10 件拾うところから始められると思います。元の依頼文を入力にして、マージされた差分を参照回答にし、テストが通ることと既存の規約に沿うことを基準にします。これは記事の手順ではなく、私の案です。

## effort は全段階で測り直す

3 社が、新モデルの低い effort が旧モデルの高い effort に並ぶ、または上回ると報告しています。比べているものがそれぞれ違うので、表にします。

| 会社 | 新モデル | 旧モデル | 結果 |
|---|---|---|---|
| Optiver（試験 88 問、各 effort 5 回、ツールなし） | Opus 5.5 medium: 75.7% | Opus 5 extra-high: 75.0% | 新モデルの出力トークンが 53% 少ない |
| Deloitte（コードレビュー、既知バグの検出率） | Opus 5.5 最低 effort: 72% | Opus 5 high: 56% | 新モデルのほうが多く検出 |
| Factory（内部 eval） | Opus 5.5 medium | Opus 5 high | 同等の結果で、出力トークンが 20〜25% 少ない |

Factory はこの結果から、Anthropic のモデルで初めて medium を既定にすると書いています。Deloitte は、品質基準を先に決めて、それを安定して満たす最も低い effort を探すやり方です。仕事の種類が変わるたびにやり直しているそうです。

Optiver のエージェント型コーディングの eval では、両モデルを high にそろえて、Opus 5.5 が同じ品質をエージェントのターン数 31% 減、出力トークン 21% 減で出しています。

## 合否だけでなく、ばらつきと手戻りも数える

Box は同じ実行で、トークン、コスト、完了までの時間、ツール呼び出しの回数を記録し、同じタスクを繰り返し走らせてばらつきも見ます。Box の Yashodha Bhavnani 氏は「1 回の実行はモデルが何をできるかを示し、繰り返しの実行は何をするかを示す」と言っています。顧客が同じ処理を契約書や請求書の全件に回すからです。

Deloitte はコードレビューで、見逃したバグと誤検知を同時に数えます。検出数だけを見ると何でも指摘するモデルが得をし、誤検知だけを見ると黙っているモデルが得をするためです。人がレビューして直す時間も数えています。回答が安くても、やり直しや修正が増えれば全体は高くつくという考えです。

cron で無人運転するエージェントなら、ばらつきと人が直す時間のほうが、1 回の成否より効くと思います。

## 全員が通る課題は外す

Optiver の市場データ課題には、ナノ秒のタイムスタンプを浮動小数点に変換すると、丸めで実在しない周期パターンが出るという落とし穴があります。Opus 5.5 は結果が不自然に規則的なことに気づき、元の値を確かめて、全精度で計算し直しました。この落とし穴はそれまでどのモデルも拾えておらず、課題の最後の難所の一つでした。そこが解けたので、この eval はほぼ飽和し、Optiver はより難しい eval を同じ分野で作る予定です。

Rogo は、新しい機能を確かめるタスクを足し、全モデルが通るようになったタスクを外しています。Wang 氏の言葉は「eval は 1 回きりのレポートではなくプロダクトとして扱う」でした。

## 試すなら

実装の細部（採点器の書き方、試行回数の決め方）は、この記事にはほとんどありません。リンク先の [eval ガイド](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)に任されていて、私はそちらを読んでいません。数字はすべて各社の自己申告で、手法も詳しくは公開されていないので、同じ差が自分の仕事で出るかは測ってみるしかありません。私なら、拾った 10 件前後のタスクを新旧モデルで、使える effort 全部について複数回走らせ、合否・トークン・所要時間・手直しの時間を並べてみます。

## 出典

- [How to evaluate new models: four best practices from six teams（Claude、2026-12-17）](https://claude.com/resources/articles/how-teams-evaluate-new-models)
- [Infrastructure noise（Anthropic Engineering）](https://www.anthropic.com/engineering/infrastructure-noise)（記事内リンクとして参照のみ）
- [Demystifying evals for AI agents（Anthropic Engineering）](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)（記事内リンクとして参照のみ）
