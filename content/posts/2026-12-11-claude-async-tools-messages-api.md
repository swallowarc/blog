---
title: "Claude の非同期ツールで、数分かかるテストを待たずに会話を続ける"
date: 2026-12-11T07:32:51+09:00
slug: "2026-12-11-claude-async-tools-messages-api"
categories: ["新機能"]
tags: ["Claude Platform", "Claude Managed Agents"]
---
Messages API でツールループを自前で書いている場合、20 分かかるテストを `run_tests` ツールにすると、結果が返るまで会話が止まります。その間にユーザーが別の質問をしても答えられません。同じレスポンスで呼んだ速いツールの結果も、遅いツールが返るまで Claude には届きません。

この問題に対して、Claude の[非同期ツール(async tools)](https://claude.com/resources/articles/async-tools)が 2026-12-09 に Messages API で一般提供になりました。Claude Managed Agents では公開ベータです。ドキュメントを読んで、自前ループに何を足すのかを整理しました。

## 1 つの呼び出しに結果が複数返る

通常のツール呼び出しは結果が 1 つで、それが返るまで会話が止まります。非同期だと、1 つの呼び出しに結果が複数になります。

1. 最初の結果として `status: "running"` をすぐ返す
2. Claude は他の作業を進めるか、ユーザーに状況を話す。やることがなければ `wait` ツールを呼ぶ
3. 完了したら、同じ `tool_use_id` に対する結果(late result)をあとから送る

公式の例(テストに 4 分かかる場合)は 3 回のリクエストで進みます。

```mermaid
sequenceDiagram
    participant A as アプリ
    participant C as Claude
    Note over A,C: リクエスト 1
    A->>C: テストを実行して
    C->>A: run_tests を呼ぶ
    Note over A,C: リクエスト 2
    A->>C: running 結果(Started job 12)
    C->>A: 実行中と伝えて wait を呼ぶ
    Note over A: wait にはまだ答えず、結果を待つ
    Note over A: 4 分後にテスト完了
    Note over A,C: リクエスト 3
    A->>C: wait への応答と run_tests の最終結果
    C->>A: 失敗したテストを報告
```

wait に答えないまま待つことを、ドキュメントは「保留(hold)」と呼んでいます。保留中、API は接続を開いたままにせず、タイムアウトも測らず、どの呼び出しが走っているかも管理しません。状態は会話の履歴からしか読まれません。ジョブを動かすのも、走っている呼び出しを覚えておくのも、待つのも、結果を送るのもアプリ側の仕事です。

## ループに足すもの

[Make tool calls async](https://platform.claude.com/docs/en/agents-and-tools/tool-use/make-tool-calls-async)に、全ループに共通する変更が書かれています。

wait ツールを、最初のリクエストから `tools` に入れ、以降 `tools` を送るリクエストにも毎回残します。

```json
{ "type": "wait_20261101", "name": "wait", "max_wait_seconds": 600 }
```

`max_wait_seconds` は Claude に伝えられるだけで、API は強制しません。上限を守らせるのはアプリです。`wait` という名前の自作ツールは wait ツールとは見なされず、同居もできません。

非同期にするかどうかは、ツール定義ではなく呼び出しごとにアプリが決めます。公式は、遅いツールは毎回 running で返す、数秒たっても終わらないときだけ running で返す、`run_in_background` のような入力を用意して Claude に選ばせる、の 3 つを挙げています。数秒で終わる呼び出しは通常の結果で返せば済み、非同期にすると結果を送るための追加のリクエストが要る分、かえって手間になります。

wait 呼び出しを保留するのは、走っている呼び出しがあり、かつ同じレスポンスに他のツール呼び出しがないときだけです。走っていなければ結果は来ません。他の呼び出しがあるなら、1 つのメッセージで全呼び出しに答える決まりなので、保留するとそちらの結果が遅れます。保留は、結果が出るか、ユーザーが発言するか、時間切れになるまで続けます。終えるときの wait への応答には推奨の文言があり、API は検証しません。

| 状況 | content |
|---|---|
| late result と一緒に返す | `A result arrived.` |
| 何も来ず、呼び出しは走ったまま | `No news. The wait ended after {seconds} seconds.` |
| 何も来ず、走っている呼び出しもない | `No call is running.` |

late result を送るときの決まりは次のとおりです。

- Claude のレスポンスを 1 つ挟まないと、同じ呼び出しに 2 つ目の結果を送れない。連続する user メッセージは API にマージされるので、分けて送っても分けたことにならない
- 1 つのメッセージには、1 つの呼び出しにつき結果を 1 ブロックだけ入れる。出力が複数あるなら 1 ブロックに連結し、`status` は最新のものにする
- 最終結果のあとは何も送らず、あとから届いた出力は捨てる
- 呼び出しと結果を `messages` に残し、ツール定義も呼び出しが終わったあとまで残す。消すと 400 エラーになる

`stop_reason` が `end_turn` でも終わりとは限りません。Claude は走っている呼び出しがあるまま、ユーザーへの返答のためにターンを終えることがあります。そこでループを抜けると結果を送れません。走っている呼び出しがなくなるまでループを続け、自前の待ち時間の上限を超えたら呼び出しを打ち切ります。

ごくまれに、Claude が late result を使わず同じツールをもう一度呼ぶことがある、とも書かれています。課金や副作用のあるツールは、すでに走っているジョブがあればそれを返す作りにしておくよう勧められています。

## 非同期にできない呼び出し

対象はリクエストで定義したカスタムツールだけです。次は非同期にできません。

- サーバーツールと MCP コネクタのツール
- bash、text editor、memory、computer use のような Anthropic スキーマのクライアントツール
- wait ツール自体
- プログラムからのツール呼び出し(programmatic tool calling)
- 結果に `tool_reference` ブロックを含む呼び出し

遅いコマンドを bash ツール経由で動かしているエージェントについて、公式は専用のカスタムツールを用意するよう書いています。たとえば `run_tests` や `run_build` にして、中でプロセスを起動し、すぐ running を返し、終了したら late result を送る形です。bash ツールの呼び出しそのものを非同期にする方法は、ドキュメントには見当たりませんでした。

## 危険な操作は自分のコードで守る

Claude は呼び出しが走っている間も動き続けるので、承認や検証が済む前にデプロイや支払いのツールを呼ぶ可能性があります。[Handle async tool output safely](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-async-tool-output-safely)は、Claude による結果の読み取りに頼ってはいけないと明記しています。守り方は 2 つです。

- 自分の記録で承認や検証が済んでいると確認できるまで、危険な呼び出しを拒否する。記録は承認者や検証システムから書き込み、Claude が送った内容やツールが中継したテキストからは書かない
- 支払先や URL のような値は、Claude の呼び出しから直接取らず、ID から自分の記録を引く

公式の例は、`issue_refund` が返金 ID だけを受け取り、承認の記録がなければ `status: "failed"` を返す、というものです。これを Go に書き直すとこうなります(私が書き直したもので、動かしてはいません)。

```go
// 承認システムだけが書き込む。会話の内容からは書かない。
var approved = map[string]bool{}

func issueRefund(refundID string) (status, content string) {
	if !approved[refundID] {
		return "failed", "Refund " + refundID + " has no approval on record. Nothing was paid."
	}
	// 金額と支払先は、自分の返金記録から引く
	return "completed", "Refund " + refundID + " is paid."
}
```

マップを複数のゴルーチンから触るなら、排他制御も要ります。

ツール出力は信用しない前提で扱います。

- 第三者のテキストは `tool_result` に入れ、system プロンプトや素の user テキストには入れない
- 出所を明記する(「外部の送信者からのメール本文」など)
- `<` を `&lt;`、`>` を `&gt;` に置き換える。Claude が正確に見るべきソースコードなどは例外

Claude がターンを終えたあとで late result だけの user メッセージを送った場合、それをユーザーの承認とは見なしません。人が書いたメッセージではないからです。

## 使える環境

モデルは Opus 4.8 以降が対象で、現行のドキュメントには Opus 5.5、Sonnet 5.5、Haiku 5.5 なども載っています。Claude Platform、Claude Platform on AWS、Google Cloud 上の Claude(Anthropic 管理)では Messages API と Managed Agents の両方で使えます。Google 管理の Google Cloud と Microsoft Foundry では、告知記事によれば Messages API のみです。

Haiku 5.5 だけ注意書きがあります。ユーザーのテキストを late result と同じメッセージに入れると結果を無視されやすいので、準備できた結果は単独のリクエストで送り、ユーザーのテキストは Claude の応答のあとに送るよう書かれています。

Managed Agents では、セッション作成時に非同期ツールを有効にするだけで、Anthropic 側がツールループを回します。Claude とサブエージェントはツールの実行中も作業を続け、ユーザーのメッセージにも応答できます。Messages API では、ここまで書いた変更が全部自分の仕事です。

## 自前ループで手間になりそうな所

wait の保留では、タイマー、新しい結果、ユーザーの割り込みの 3 つを同時に待つことになります。Go なら select で書けそうです。ここに書いたのはドキュメントの内容で、API を呼んで挙動を確かめてはいません。

## 出典

- [Keep agents working while they wait for tools(Claude、2026-12-09)](https://claude.com/resources/articles/async-tools)
- [Async tools(Claude Platform Docs)](https://platform.claude.com/docs/en/agents-and-tools/tool-use/async-tools)
- [Make tool calls async(Claude Platform Docs)](https://platform.claude.com/docs/en/agents-and-tools/tool-use/make-tool-calls-async)
- [Handle async tool output safely(Claude Platform Docs)](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-async-tool-output-safely)
