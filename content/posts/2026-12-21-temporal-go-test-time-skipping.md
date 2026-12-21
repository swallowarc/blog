---
title: "Temporal の Go テストで、30 日スリープや 1 時間おきのリトライを待たずに確かめる"
date: 2026-12-21T12:04:28+09:00
slug: "2026-12-21-temporal-go-test-time-skipping"
categories: ["tips"]
tags: ["Temporal"]
---
30 日眠ってからメールを送るワークフローや、1 時間空けて 4 回までリトライする課金処理のテストを書こうとして、実時間を待つわけにもいかず手が止まることがあります。Go SDK のテスト環境 `testsuite.TestWorkflowEnvironment` には時計を進める仕組みがあり、`go test` の中で数ミリ秒で確かめられます。試してみると、挙動が分かりにくい箇所が 3 つありました。

確認した環境は Go 1.24.5、`go.temporal.io/sdk` v1.53.0 です。以下の数字はすべてこの組み合わせで実際に走らせた出力です。

## 時計はいつ進むのか

[公式のテストの文書](https://docs.temporal.io/develop/go/testing-suite)によると、テスト環境はモックの時計を持っていて、ワークフローがブロックされ、かつ実行中の Activity が無いときに、次のタイマーまで自動で進めます。24 時間の `workflow.Sleep` だけのワークフローで測ると、こうなります。

```go
func TimerWorkflow(ctx workflow.Context) error { return workflow.Sleep(ctx, 24*time.Hour) }
```

```
wf_test.go:80: wall=76.417µs
```

実時間で 76 マイクロ秒です。特に設定はいりません。

### Activity が動いている間は進まない

「Activity 実行中は進まない」の意味は、次のワークフローで確かめました。Activity（実時間で 1.5 秒 `time.Sleep` する）と 1 時間のタイマーを同時に走らせて、先に終わったほうを返します。

```go
func RaceWorkflow(ctx workflow.Context) (string, error) {
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{StartToCloseTimeout: time.Minute})
	act := workflow.ExecuteActivity(ctx, Slow)
	timer := workflow.NewTimer(ctx, time.Hour)
	var first string
	sel := workflow.NewSelector(ctx)
	sel.AddFuture(act, func(workflow.Future) { first = "activity" })
	sel.AddFuture(timer, func(workflow.Future) { first = "timer" })
	sel.Select(ctx)
	return first, nil
}
```

`Slow` は実時間で 1.5 秒 `time.Sleep` するだけの Activity で、モックせずそのまま登録して走らせた結果です。

```
first=activity wall=1.500494453s simulated=0s
```

1 時間のタイマーは Activity が終わるまで発火せず、Activity が勝ちました。テスト環境は Activity を実時間で待ちます。つまり、実際の Activity をモックせずに走らせると、そのテストは遅くなるだけでなく、「タイマーのほうが先に切れる」という本番の状況も再現できません。

Activity を `OnActivity(...).Return(nil).After(2 * time.Hour)` でモックすると、この「遅れ」も模擬時間になります。

```go
env.OnActivity(Slow, mock.Anything).Return(nil).After(2 * time.Hour)
```

```
mock After(2h): first=timer wall=259.308µs
```

今度は 1 時間のタイマーが勝ち、実時間は 259 マイクロ秒です。タイムアウトや「遅い Activity と競争するタイマー」の分岐は、この `After` で書くのが早いです。

### ワークフロー内の `time.Sleep` は進まない

ワークフローの中で `time.Sleep` を書いてしまった場合は、スキップされません。公式のコード例にも、`time.Sleep()` はテスト環境がスタブにしないので `workflow.Sleep()` を使うこと、というコメントがあります。実際に 2 秒の `time.Sleep` を入れたワークフローを流すと、こうなりました。

```
err=workflow execution error (type: RealSleepWorkflow, ...): [TMPRL1101] Potential deadlock detected: workflow goroutine "root" didn't yield for over 1s
```

遅くなるだけでなく、1 秒で deadlock 検出に引っかかってワークフローが失敗します。

## 何日も眠るワークフローの途中を見る

自動スキップはワークフローが終わるまで一気に進むので、途中の状態は見られません。途中を見たいときに使うのが `env.RegisterDelayedCallback` です。指定した模擬時間になったらコールバックを呼ぶので、そこで Activity の呼び出し回数を数えたり、Query やシグナルを送ったりします。公式の例は、90 日進めて Activity が 3 回呼ばれていることを確認し、`complete` シグナルを送って以降は呼ばれないことを見る形になっています。

同じ形のワークフローを自分で書いて試しました。30 日タイマーが発火するたびに Activity を呼び、`complete` シグナルが来たら終わります。

```go
func LoopWorkflow(ctx workflow.Context) error {
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{StartToCloseTimeout: time.Minute})
	sig := workflow.GetSignalChannel(ctx, "complete")
	for n := 1; ; n++ {
		timerCtx, cancel := workflow.WithCancel(ctx)
		timer := workflow.NewTimer(timerCtx, 30*24*time.Hour)
		stop := false
		sel := workflow.NewSelector(ctx)
		sel.AddFuture(timer, func(workflow.Future) {})
		sel.AddReceive(sig, func(c workflow.ReceiveChannel, _ bool) { c.Receive(ctx, nil); stop = true })
		sel.Select(ctx)
		cancel()
		if stop {
			return nil
		}
		if err := workflow.ExecuteActivity(ctx, SendReminder, n).Get(ctx, nil); err != nil {
			return err
		}
	}
}
```

テストはこうです。

```go
env.OnActivity(SendReminder, mock.Anything, mock.Anything).
	Run(func(mock.Arguments) { calls++ }).Return(nil)
env.RegisterDelayedCallback(func() {
	require.Equal(t, 3, calls)
	env.SignalWorkflow("complete", nil)
}, 90*24*time.Hour+time.Minute)
env.ExecuteWorkflow(LoopWorkflow)
```

```
calls=3 simulated=2160h1m0s wall=1.029895ms
```

90 日と 1 分の模擬時間が、実時間 1 ミリ秒です。

ここでつまずきました。遅延を `90*24*time.Hour` ちょうどにして `+time.Minute` を外すと、コールバックの中で見える呼び出し回数が 3 ではなく 2 になりました。

```
exact 90d: calls seen in callback=2
```

3 回目の 30 日タイマーと遅延コールバックが同じ時刻に重なり、コールバックが先に呼ばれたためです。

```mermaid
sequenceDiagram
    participant E as テスト環境
    participant C as コールバック
    participant W as ワークフロー
    participant A as Activity
    E->>E: 模擬時間が 90 日に届く
    E->>C: 先に呼ぶ（この時点で calls は 2）
    E->>W: 3 回目のタイマーを発火
    W->>A: SendReminder の 3 回目
```

タイマーの区切りと同じ時刻を指定すると、その回の Activity が呼ばれる前の状態を見ます。「3 回目が終わったあと」を見たいなら、少しずらして指定します。

Query もシグナルも、ドキュメントの注意書きにあるとおり、`ExecuteWorkflow` が返ったあとか、`RegisterDelayedCallback` のコールバックの中から呼びます。`ExecuteWorkflow` の前に呼ぶと panic になるそうです。

## 長いリトライ間隔は、テスト環境の既定値に注意

リトライ間隔が長い Activity も同じ方法で試せます。初回間隔 1 時間、係数 2、最大 4 回のポリシーで、Activity は 2 回失敗して 3 回目に成功させました。

```go
RetryPolicy: &temporal.RetryPolicy{
	InitialInterval: time.Hour, BackoffCoefficient: 2, MaximumAttempts: 4,
},
```

```
attempts=3 simulated=2h0m0s wall=779.17µs
```

SDK のバックオフの計算式（初回間隔 × 係数の（試行回数 − 1）乗）なら、1 時間 + 2 時間で 3 時間のはずなのに、経過は 2 時間でした。4 回とも失敗させると 7 時間（1+2+4）のはずが 3 時間です。

SDK のソースを読むと、テスト環境の `ensureDefaultRetryPolicy` が、`MaximumInterval` が未設定のとき初回間隔と同じ値を入れていました。このためバックオフが 1 時間で頭打ちになります。`MaximumInterval: 100 * time.Hour` を明示すると、7 時間（1+2+4）になりました。

```
with MaximumInterval=100h simulated=7h0m0s
```

本番サーバー側の `MaximumInterval` の既定値は調べていません。バックオフの経過時間まで検証したいテストなら、`MaximumInterval` をテスト対象の側で明示しておけば、環境の既定値に左右されません。リトライの回数だけを見るテストでは、この差は出ません。

同じソースに、無制限リトライだと自動スキップで CPU が空回りするため、`MaximumAttempts` 未指定のときテスト環境は 10 回で打ち切るという趣旨のコメントもありました（`defaultMaximumAttemptsForUnitTest = 10`）。「無限にリトライする」設計のテストは、この上限で止まります。

## 並列実行と Replay

公式の文書によれば、時間は `TestWorkflowEnvironment` のインスタンス全体の性質で、スキップは同じインスタンスで走っている全部のテストに効きます。時間の挙動が違うテストは、別インスタンスにするか直列で走らせます。文書の例では、「自動スキップのテストは並列、手動スキップは直列、スキップなしは並列」と分けています。テストごとに `NewTestWorkflowEnvironment()` を作る（suite なら `SetupTest` で作る）形にしておけば、このことは意識せずに済みます。今回の検証も、テストごとに環境を作っています。

もう一つ、時間スキップで確認できないのは非決定性です。テスト環境は今のコードを最初から走らせるだけなので、すでに動いているワークフローの履歴と今のコードが食い違うかは分かりません。文書は、ワークフロー定義を変えるときの CI で `worker.WorkflowReplayer` を使い、本番の Event History を再生するよう勧めています。30 日眠るワークフローは、デプロイ時点で必ず誰かが眠っているので、この確認が効きます。

## 出典

- [Testing - Go SDK | Temporal Documentation](https://docs.temporal.io/develop/go/testing-suite)
- [testsuite package - go.temporal.io/sdk/testsuite](https://pkg.go.dev/go.temporal.io/sdk/testsuite)
- [worker.WorkflowReplayer](https://pkg.go.dev/go.temporal.io/sdk/worker#WorkflowReplayer)
- [Temporal Go SDK v1.53.0 のソース（internal_workflow_testsuite.go ほか）](https://github.com/temporalio/sdk-go/tree/v1.53.0/internal)
