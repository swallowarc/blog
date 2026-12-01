---
title: "Amazon Ergo は Go の Issue 修正に使えるか、公式の数字から読む"
date: 2026-12-02T08:24:41+09:00
slug: "2026-12-02-amazon-ergo-go-issue-benchmarks-cost"
categories: ["新機能"]
tags: ["Amazon Ergo", "Amazon Bedrock"]
---
Claude Code や Codex CLI で、作業によってモデルを替えている人は多いと思います。12 月 1 日に Amazon が出した [Amazon Ergo](https://www.aboutamazon.com/amazon-ergo)（オープンウェイトのコーディング向けモデル）は、「速くて安い」を前面に出しています。これが日々の修正で替える理由になるのかを、公式の数字から読んでみました。物差しとして、次の架空の Issue を 1 件渡す場面を使います。

> Go 製 API で、同じリクエストを再送すると注文が二重登録される。原因を調べ、修正し、回帰テストを追加してほしい。

結論から言うと、Opus 5.5 や GPT-6 Astra に並ぶ根拠は、公式の数字からは読み取れませんでした。一方で、速度と単価は魅力的なので、自分のリポジトリで試す価値はあると私は思います。採用するかどうかは、差し戻しまで含めた総費用で決めるのがよさそうです。

## Ergo はどこに当たるか

この Issue では、コードを読んで次の操作を決めるのがモデル、ファイルを編集して `go test` を走らせるのが開発ツールです。Ergo はモデルで、開発ツールは Claude Code、Codex CLI、OpenCode、Kiro のどれかです。モデルを API で提供するのが Amazon Bedrock です。[Bedrock のモデルカード](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html)では、Claude Code だけは LiteLLM プロキシが必要だと書かれています。

## 「コーディングに強い」の中身

この Issue に近い 3 つの評価を抜きます。pass@1 は、1 回目の試行で課題を解けた割合で、再試行は含みません。

| 評価 | 何を測るか | 測った人 | Ergo | 主な比較相手 |
|---|---|---|---|---|
| DeepSWE（pass@1） | 公開のエージェント型コーディング評価 | Amazon | 74.2 | Kimi K3.1 Pro 77.9、Opus 5.5 71.3、GPT-6 Astra 71.2 |
| FrontierSWE v2（スコア） | 公開のコーディング評価 | Ergo は Amazon、Opus 5.5・GPT-6 Astra は独立リーダーボード | 31.5 | Opus 5.5 62.3、GPT-6 Astra 65.5、Kimi K3.1 Pro 29.3 |
| AI SWE（FMR-Bench、pass@1） | Amazon 社内の実務タスク | Amazon | 65.4 | Opus 5.5 85.3、GPT-6 Astra 80.8、GPT-5.5 55.3、Kimi K3.1 Pro 58.6 |

DeepSWE では、Ergo が Opus 5.5 と GPT-6 Astra を上回っています。ただし発表ページの見出しは「Ergo rank #2」で、Kimi K3.1 Pro が上です。詳細な表には Fable 5.2 の 75.2 もあり、それを含めると Ergo は 3 番目になります。

FrontierSWE v2 と AI SWE では、Opus 5.5 と GPT-6 Astra に大きな差をつけられています。理由は、公開されている資料からは特定できませんでした。個別のスコアから言えるのは、AI SWE では前世代の GPT-5.5（55.3）と Opus 4.8（40.8）を上回っていること、FrontierSWE v2 では Opus 5.5 の約半分だということです。FrontierSWE v2 では、Ergo の値が Amazon の測定で、比較相手の値は独立リーダーボードのものです。測った人が違う点には注意が必要です。

「米国のオープンウェイトモデルで首位」という主張は、Amazon が報告する 7 つのコーディング評価と、Amazon が選んだ比較対象が範囲です。発表ページには、どのモデルを米国製として数えたかの説明がありません。Terminal-Bench 4.0 では Ergo が 46.2、Kimi K3.1 Pro が 63.3 で、オープンウェイト全体では首位ではありません。

## 「速い・安い」をタスク単位で読む

Amazon は AI SWE で、Ergo が 1 タスク平均 14.3 分・1.41 ドル、Kimi K3.1 Pro が 21.7 分・1.58 ドルだと報告しています。発表では「50% 速い、約 10% 安い」とまとめられています。数字だけを見ると、時間は約 34% の短縮、費用は約 11% の減少です。この比較で、ツール構成や Kimi 側の単価をどう置いたかは、私が読んだ範囲では書かれていませんでした。

費用には 3 つの層があります。

- トークン単価：Bedrock のグローバル推論で、入力 1 ドル、出力 3 ドル、キャッシュ読み出し 0.03 ドル（100 万トークンあたり）。米国限定のプロファイルは 1.1 ドルと 3.3 ドルです。2026 年 12 月 2 日にモデルカードで確認しました
- 1 回の試行の費用：単価に、使ったトークン数を掛けたものです。[Hugging Face のモデルカード](https://huggingface.co/Amazon-FMR/Ergo)によると、Ergo は推論の深さを変えられず、常に推論します。簡単な修正でも出力が増えるかもしれません
- 受け入れられるまでの費用：差し戻しがあれば、再実行と人のレビューが加わります

冒頭の Issue で考えます。1 回目でテストが通りレビューも通れば、費用は 1 回の試行分です。レビューで「冪等キーの競合を見ていない」と差し戻されれば、試行は 2 回分になり、レビューも増えます。平均 1.41 ドルは Amazon の社内タスク全体の平均なので、この Issue の見積もりには使いません。

チームで記録しておくとよいのは、次の項目です。

- 1 回目の修正でテストが通ったか
- レビューで何を指摘されたか（再現しないテスト、範囲外の変更など）
- 再実行の回数
- 開始から受け入れまでの経過時間
- トークン使用量と、そこから計算した費用

## オープンウェイトで何ができて、何が要るか

[ライセンス原文](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-license.html)は短く、次のように読めます。

- 重みは Hugging Face から無料で入手できます
- 使用、複製、ファインチューニング、改変、再配布、販売が許されています。商用利用も含みます
- ライセンス文の同梱と、利用規定の遵守が条件です
- 「モデルを API で第三者に提供する事業」を営み、関連会社を含む年間総収益が 2,000 万ドルを超える場合は、Amazon と別途契約が必要です。社内利用や、自社製品の一機能として使う場合は対象外とされています

使い方は 3 通りです（12 月 2 日時点）。

| | Bedrock | Kiro | セルフホスト |
|---|---|---|---|
| 必要なもの | AWS アカウントと API キー | Kiro のアカウント | 後述の GPU サーバー |
| 料金 | 従量課金（上記の単価） | Ergo の扱いは未確認 | 機材と電力 |
| 日本から | 利用可（下記） | 未確認 | 可 |

Bedrock はリージョン内推論に対応しておらず、グローバルか米国のクロスリージョン推論だけです。モデル ID は `global.amazon.ergo-1.0` を使います。モデルカードの表では、東京と大阪はグローバルが ✓、米国限定は ✗ でした。つまり日本から呼べますが、リクエストはリージョンをまたぎます。データの所在に制約がある場合は、ここが引っかかります。Kiro は、発表に「今日から使える」とあるだけで、課金方法は確認できていません。

セルフホストの規模を見ると、Ergo は総パラメータ 1.1T、トークンあたり 55B の MoE（Mixture of Experts）です。Hugging Face の配布は MXFP4 で 626 GB、MXFP8 で 1.17 TB、BF16 で 2.22 TB です。[vLLM のレシピ](https://recipes.vllm.ai/Amazon-FMR/Ergo)の例は 8 基構成の GPU ノード（H200、B300 など）で、[SGLang の手引き](https://docs.sglang.io/cookbook/autoregressive/Amazon/Ergo)も GB300 4 基が最小の出発点です。

では、VRAM 16 GB クラスの GPU 1 枚の PC で試せるでしょうか。前提は、最小の MXFP4（626 GB）を使うことです。

- 起動できるか：重みが VRAM の約 39 倍です。システムメモリに 700 GB 近く積めば、理屈の上では組めるかもしれませんが、公式の手順にはありません。一般的な PC では起動できないと思います
- 実用的な速度か：仮にメモリへ置けても、毎トークン 55B 分の重みを読みます。4 ビット程度として約 30 GB、メモリ帯域を 80 GB/s とすると、1 秒に数トークンが上限です。Bedrock の 400 トークン/秒とは桁が違います。これは私の概算で、公式の数字ではありません

16 GB クラスの GPU でのローカル実行は現実的ではなく、試すなら Bedrock 経由になります。

## 自分のリポジトリで比べる

Go の既存リポジトリで、直近に直した小さな不具合を 3〜5 件選びます。

1. 開始コミットを、修正前の状態に固定します
2. 普段のモデルと Ergo に、同じ Issue 文、同じツール（たとえば Codex CLI）、同じテストコマンドを渡します
3. 打ち切り条件を揃えます（時間 30 分、またはトークン上限など）
4. 修正が正しいか（既存と追加のテスト）、レビューで見つかった問題、所要時間、総費用（再実行を含む）を記録します

判断基準は、先に決めておきます。私なら、次の 3 つが満たされたら日常の小さな修正に Ergo を採用します。

- 1 回目でテストが通る割合が、普段のモデルと近い
- レビューでの差し戻しが増えていない
- 受け入れまでの総費用か時間が、明確に下回る

差し戻しが目立つ場合は、速さと安さを活かして複数案を出させる使い方なら試せるかもしれません。件数が少ないので、結果は目安です。

## 出典

- [Introducing Amazon Ergo（Amazon、公式発表）](https://www.aboutamazon.com/amazon-ergo)
- [Amazon Ergo-1.0（Amazon Bedrock モデルカード）](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html)
- [Amazon Ergo Open-Weights License](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-license.html)
- [Use Amazon Ergo-1.0 with coding tools](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0-coding-tools.html)
- [Amazon-FMR/Ergo（Hugging Face）](https://huggingface.co/Amazon-FMR/Ergo)
- [vLLM Recipes: Amazon-FMR/Ergo](https://recipes.vllm.ai/Amazon-FMR/Ergo)
- [SGLang Cookbook: Amazon Ergo](https://docs.sglang.io/cookbook/autoregressive/Amazon/Ergo)
