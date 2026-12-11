---
title: "Go の Temporal ワークフローを Continue-As-New で区切る"
date: 2026-12-11T12:03:47+09:00
slug: "2026-12-11-temporal-go-continue-as-new"
categories: ["tips"]
tags: ["Temporal", "Go"]
---
数か月動かしっぱなしにするワークフローを書いていて、サーバーのログに履歴 10,240 イベントの警告が出たら、そろそろ区切りどころを考える頃合いです。[公式のイベント履歴の説明](https://docs.temporal.io/workflow-execution/event)によると、警告の次は 51,200 イベントで、超えるとワークフローは終了させられます。Update が 2,000 件、Signal が 10,000 件を超えた場合も同じです。実行時間には制限がなく、数えられているのは履歴のイベント数と件数です。

区切る手段が Continue-As-New です。いまのワークフローを正常終了させ、同じ Workflow ID、新しい Run ID、空の履歴で、同じワークフローを引数つきで起動し直します。以下は Go で書くときの判断と、はまりやすい点です。公式のサンプルとドキュメントを読み、テスト環境で少し動かしました。

## 切る条件は SDK の提案に任せる

切る条件は、固定の回数ではなく `workflow.GetInfo(ctx).GetContinueAsNewSuggested()` にします。[設計パターンのページ](https://docs.temporal.io/design-patterns/continue-as-new)によると、分岐によって 1 周で増えるイベント数が違うため、固定回数だと早すぎたり遅すぎたりします。提案はサーバー側が実際の履歴を見て出す値なので、その差を気にしなくて済みます。

判定する場所は、状態が一貫している地点です。1 件処理してカーソルを進めた直後が典型で、同じページの例もそうなっています。

```go
for _, record := range batch {
    if err := workflow.ExecuteActivity(ctx, Process, record).Get(ctx, nil); err != nil {
        return err
    }
    totalProcessed++
    cursor = record.ID

    if workflow.GetInfo(ctx).GetContinueAsNewSuggested() {
        return workflow.NewContinueAsNewError(ctx, DataProcessorWorkflow, cursor, totalProcessed)
    }
}
```

## 状態は引数で渡す

新しい Run が受け取れるのは引数だけです。[Go SDK のドキュメント](https://docs.temporal.io/develop/go/continue-as-new)は、最初から「現在の状態」を引数に持てる形にしておき、最初の呼び出し元は `nil` を渡すよう勧めています。状態を 1 つの構造体にまとめ、`State *MyState` のように渡すと扱いやすくなります。

引数は新しい Run の最初のイベントに保存されます。大きな状態を渡すと起動が遅くなり、保存コストも増えるので、持ち回るのはカーソルと集計値くらいにします。

## Signal と Update が残っているとき

ハンドラの中から Continue-As-New しないでください。メインのワークフロー側で、ハンドラが終わるのを待ってから `NewContinueAsNewError` を返します。Go には `workflow.AllHandlersFinished(ctx)` があり、公式の [samples-go](https://github.com/temporalio/samples-go/blob/main/safe_message_handler/workflow.go) ではこう使っています。

```go
if cm.shouldContinueAsNew(ctx) {
    err := workflow.Await(ctx, func() bool {
        return workflow.AllHandlersFinished(ctx)
    })
    if err != nil {
        return ClusterManagerResult{}, err
    }
    return ClusterManagerResult{}, workflow.NewContinueAsNewError(ctx, ClusterManagerWorkflow, ClusterManagerInput{State: &cm.state})
}
```

ハンドラが動いていなくても、チャネルに届いたまま読まれていない Signal は新しい Run に引き継がれない、と設計パターンのページに書かれています。`GetSignalChannel` で受けているなら、切る前に読み切り、残りは引数で運びます。

流れはこうなります。

```mermaid
flowchart TD
    A["1 周の処理が終わる"] --> B["Suggested が true か"]
    B -- いいえ --> A
    B -- はい --> C["ハンドラの完了を待つ"]
    C --> D["Signal チャネルを読み切る"]
    D --> E["状態を引数にして NewContinueAsNewError を返す"]
```

子ワークフローがある場合は、Continue-As-New で現在の実行が閉じるときに、親が閉じたときの扱い（Parent Close Policy）が子に適用され、既定では子が terminate されます。生かしたい子は `ABANDON` にして、子の Workflow ID を引数で運びます。

外から Signal や Query を送る側も見直しが要ります。Run ID は切るたびに変わるので、古い Run ID を指定していると「すでに完了している」というエラーになります。Run ID は空にして Workflow ID だけで送ります。

## エラーは包まずに返す

`NewContinueAsNewError` が返すのは特別なエラーで、ワークフロー関数からそのまま返すと次の Run が始まります。ドキュメントは「ラップしない」と書いています。実際にどうなるか、Go 1.27.5 と Go SDK v1.53.0 のテストスイートで、返し方を 3 通りに変えて試しました。

- そのまま返す
- `fmt.Errorf("checkpoint: %w", err)` で包んで返す
- `fmt.Errorf("checkpoint: %v", err)` で包んで返す

そのまま返した場合と `%w` で包んだ場合は、テスト側で `errors.As` を使って `*workflow.ContinueAsNewError` を取り出せました。SDK のソースでも、完了時の判定は `errors.As` になっています。一方 `%v` で包むと取り出せず、Continue-As-New ではなく普通のワークフロー失敗になります。しかもメッセージは `checkpoint: continue as new` で、ログを眺めただけでは見分けがつきません。`%w` なら動くはずですが、実サーバーでは確かめていないので、私はドキュメントどおり包まずに返します。

## ユニットテストでは値を環境から与える

公式のドキュメントとサンプルには、テスト用のフックがあります。入力に `TestContinueAsNew` というフラグを持たせ、`true` のときだけ `maxHistoryLength` を小さな値（サンプルでは 120）にします。そして切る判定で、提案が true でなくても、`GetCurrentHistoryLength()` が `maxHistoryLength` を超えていれば切るようにします。本物の履歴が短いうちに Continue-As-New まで到達させるための仕掛けです。

これは実サーバーを相手にしたテストなら働きますが、`go.temporal.io/sdk/testsuite` のユニットテスト環境では働きませんでした。ループを 40 回まわし、閾値を 30 にしても、一度も切られず結果 40 を返して終わりました。テスト環境は履歴を実際には作らないようで、履歴長が増えないためです。

ユニットテストでは、環境に値を設定します。

```go
env := s.NewTestWorkflowEnvironment()
env.SetContinueAsNewSuggested(true) // GetContinueAsNewSuggested() の戻り値を決める
// env.SetCurrentHistoryLength(n) も使える
env.ExecuteWorkflow(Wf, in)

err := env.GetWorkflowError()
var ce *workflow.ContinueAsNewError
if !errors.As(err, &ce) {
    t.Fatalf("continue as new されていない: %v", err)
}
// ce.Input に次の Run への引数が入っている
```

`ce.Input` から次の Run に渡る引数を取り出して中身を確かめられます。私の手元では `{"Cursor":1,"Total":1,...}` が取れたので、カーソルと累計が引き継がれていることをここで確認できます。

## 向いているものと、向かないもの

向いているのは、定期的に動き続けるもの、終わりのないデータを処理するもの、状態を溜めていくエンティティ型のワークフローです。1,000 イベントに満たない短いワークフローや、監査のために 1 本の履歴を残したいものには向きません。決まった時刻に動かすだけなら、Continue-As-New を自前で回すより Schedule のほうが素直です。

[概念のページ](https://docs.temporal.io/workflow-execution/continue-as-new)には、上限以外の理由も書かれています。長く動くワークフローは古いコードのまま走り続けてバージョン互換の問題を抱えやすいので、デプロイの頻度に合わせて切ると、同時に動くバージョンを少なくできるそうです。

切ると困る点もあります。履歴が Run ごとに分かれるので、調査は Run をまたいで追います。Query で見えるのは今の Run の状態だけです。引数の形を変えるときは、動いている古い Run が渡してくる古い形も読めるようにしておきます。

## 出典

- [Continue-As-New - Go SDK](https://docs.temporal.io/develop/go/continue-as-new)
- [Continue-As-New Pattern](https://docs.temporal.io/design-patterns/continue-as-new)
- [Continue-As-New（概念）](https://docs.temporal.io/workflow-execution/continue-as-new)
- [Events and Event History](https://docs.temporal.io/workflow-execution/event)
- [samples-go: safe_message_handler/workflow.go](https://github.com/temporalio/samples-go/blob/main/safe_message_handler/workflow.go)
