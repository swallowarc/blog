---
title: "Temporal のワークフローコードを変える前に、過去の履歴でリプレイして確かめる"
date: 2026-12-02T12:06:38+09:00
slug: "2026-12-02-temporal-go-replay-test-before-deploy"
categories: ["tips"]
tags: ["Temporal"]
---
実行中のワークフローがある状態で Go のワークフローコードを直すとき、SDK の自動チェックにどこまで任せてよいのかを知りたくて、小さなワークフローを書いて試しました。結果、自動チェックは思ったより浅く、引数の変更は見ませんし、後ろに足した処理も、履歴がそこに届いていなければ見つかりません。

確実なのは、本番から取った過去の履歴を `worker.WorkflowReplayer` で新しいコードに通すテストを CI に置くことです。そのとき履歴は、実行中のものだけでなく完了したものも入れてください。理由は下の実験で示します。

## 公式が言っていること

Go SDK は実行時に、`ExecuteActivity`、`NewTimer`、`Sleep`、`SideEffect` などの呼び出しが増えた・減った・順序が変わったときに非決定性エラーを出します。ただし[バージョニングのドキュメント](https://docs.temporal.io/develop/go/versioning)は、このチェックは徹底したものではなく、たとえば Activity の入力引数や Timer の時間は見ない、と書いています。そこで[テストのドキュメント](https://docs.temporal.io/develop/go/testing-suite)は、Workflow Type や Task Queue ごとに最近の実行中・完了済みの履歴を代表的に取り、リプレイにかけ、エラーが出たら CI を落とす、という手順を勧めています。

## 試したこと

Go 1.26、Temporal Go SDK v1.52.0 で、次のワークフローを書きました。Activity A を実行し、signal を待ち、Activity B を実行するだけです。

```go
func Order(ctx workflow.Context, id string) (string, error) {
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{StartToCloseTimeout: time.Minute})
	var r1 string
	if err := workflow.ExecuteActivity(ctx, ActivityA, id).Get(ctx, &r1); err != nil {
		return "", err
	}
	workflow.GetSignalChannel(ctx, "go").Receive(ctx, nil)
	var r2 string
	err := workflow.ExecuteActivity(ctx, ActivityB, r1).Get(ctx, &r2)
	return r2, err
}
```

SDK の `testsuite.StartDevServer` でローカルに開発サーバーを立て、このワークフローを 2 本走らせました。1 本は signal を待っている途中（open）、もう 1 本は signal を送って完了（done）まで進めたものです。履歴を JSON で保存し、以降はサーバー無しで、変更したコードにリプレイしました。

```go
r := worker.NewWorkflowReplayer()
r.RegisterWorkflowWithOptions(changedOrder, workflow.RegisterOptions{Name: "Order"})
err := r.ReplayWorkflowHistoryFromJSONFile(nil, "hist-open.json")
```

変更ごとの結果です。

| 変更 | open の履歴 | done の履歴 |
|---|---|---|
| 変更なし | OK | OK |
| ActivityA を ActivityC に差し替え | NG | NG |
| Activity に渡す引数だけ変更 | OK | OK |
| signal のあと、ActivityB の前に Sleep を追加 | OK | NG |
| `workflow.GetVersion` で ActivityA / ActivityC を分岐 | OK | OK |

差し替えのエラーは `[TMPRL1100] nondeterministic workflow: history event is ActivityTaskScheduled: ...` で、履歴は ActivityA を求めているのにコードが別のものを呼んだ、という内容でした。Sleep を足した done のエラーは `lookup failed for scheduledEventID to activityID` と、何のことかわかりにくい文面でした。ただ同じ `TMPRL1100` なので、文面より番号で見たほうが楽だと思います。

## すり抜ける 2 つの変更

引数だけを変えた変更は、open も done もリプレイに通りました。ドキュメントどおり、SDK は引数を見ません。しかも、すでに実行された Activity の結果は履歴から再利用されるので、新しい引数が効くのは、これからスケジュールされる Activity だけだと私は理解しています。コードを読むと全員に効きそうに見えるので、ここは読み違えやすいです。

Sleep の追加は、done だけが落ちました。open の履歴は signal を待つ地点で止まっていて、追加した Sleep にまだ到達していないからです。

```mermaid
flowchart LR
    A["ActivityA 完了"] --> B["signal 待ち"]
    B --> C["追加した Sleep"]
    C --> D["ActivityB"]
    O["open の履歴はここまで"] -.-> B
    N["done の履歴はここまで"] -.-> D
```

open の履歴だけで確認していると、本番で signal が届いて先に進んだ瞬間に壊れます。完了した履歴は全経路を通っているので、こちらを必ず混ぜます。ただし完了した履歴も、実際に通った分岐しか含みません。エラー処理や、signal が来ずにタイムアウトする側の経路を変えるなら、その経路を通った履歴を探すか、わざと作って足す必要があります。

## 通らなかったとき、どう直すか

差し替えのような変更は、`GetVersion` で分岐するのが公式の手順です。表の最終行がそれで、コードはこうです。

```go
v := workflow.GetVersion(ctx, "first-step", workflow.DefaultVersion, 1)
if v == workflow.DefaultVersion {
	err = workflow.ExecuteActivity(ctx, ActivityA, id).Get(ctx, &r1)
} else {
	err = workflow.ExecuteActivity(ctx, ActivityC, id).Get(ctx, &r1)
}
```

マーカーを持たない古い履歴は `DefaultVersion` として扱われ、open も done も通りました。

パッチを消すときは、まず、その変更前に始まった実行が残っていないことを確かめます。バージョニングのドキュメントによると、`WorkflowType = "..." AND ExecutionStatus = "Running" AND TemporalChangeVersion IS NULL` で、マーカーなしの実行中のものを探せます。残っていなければ、`GetVersion` の下限を `DefaultVersion` から 1 に上げて、`DefaultVersion` 側の分岐を削除します。ただし `GetVersion` の呼び出し自体は残します。古い実行が万一残っていた場合にその地点で止めるためで、同じ箇所をさらに変えるときは上限を上げるだけで済むからです。

## パッチか、Worker Versioning か

公式は、バージョン付きのデプロイができるなら、パッチよりも [Worker Versioning](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning) を既定にするよう書いています。Pinned にした Workflow は、始まったバージョンのワーカーで最後まで動くので、パッチが要りません。ただし、その古いワーカーを動かし続けることが前提です。ワーカーのバージョンより長く生きる Workflow は Auto-Upgrade にして、パッチで守る、とも書かれています。私は Worker Versioning を動かしたことがなく、運用上の勘所は書けません。

私の考えでは、数分から数時間で終わるワークフローが中心なら Pinned に任せ、数日以上生きるものはパッチを前提にするのが自然です。どちらの場合も、リプレイテストは変更が非決定的かどうかを知る手段として残ります。

## CI に入れる

履歴を `testdata/histories/` に置いて、全部をリプレイするテストにするとこうなります。上の 2 本の履歴で実際に動かして、2 ファイルとも通ることを確かめました。

```go
func TestReplayAll(t *testing.T) {
	files, _ := filepath.Glob("testdata/histories/*.json")
	for _, f := range files {
		r := worker.NewWorkflowReplayer()
		r.RegisterWorkflow(Order)
		if err := r.ReplayWorkflowHistoryFromJSONFile(nil, f); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
}
```

履歴の取得は、公式がコード例を出している `client.GetWorkflowHistory` を使うか、Temporal CLI で書き出します。私が使った JSON は SDK で取って `protojson` で保存したもので、CLI が書き出す JSON をそのまま渡せるかは試していません。

また、Event History には Activity の入出力がそのまま入ります。履歴をリポジトリにコミットするなら、個人情報などが入っていないか確認してからにしてください。

## 出典

- [Versioning - Go SDK | Temporal Documentation](https://docs.temporal.io/develop/go/versioning)
- [Testing - Go SDK | Temporal Documentation](https://docs.temporal.io/develop/go/testing-suite)
- [Worker Versioning | Temporal Documentation](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)
