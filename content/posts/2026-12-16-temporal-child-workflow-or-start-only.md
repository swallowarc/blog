---
title: "Temporal で別の Workflow を起動して手放す方法と、Child Workflow との使い分け"
date: 2026-12-16T12:02:18+09:00
slug: "2026-12-16-temporal-child-workflow-or-start-only"
categories: ["tips"]
tags: ["Temporal"]
---
注文の Workflow の途中で、通知用の Workflow を走らせたいとします。結果は待たないし、注文の Workflow が終わっても通知は最後まで動いてほしい。Go なら `workflow.ExecuteChildWorkflow` で書けそうに見えますが、デフォルトのままだと、親が終わった時点で子は強制終了されます。

```mermaid
flowchart TD
    A["別の Workflow を動かしたい"] --> B{"結果を待つ?"}
    B -->|"待つ"| C["Child Workflow"]
    B -->|"待たない"| D{"親が終わったら<br/>子も止めたい?"}
    D -->|"止めたい"| C
    D -->|"止めない"| E["ABANDON の Child Workflow<br/>または Activity から起動"]
```

図の右下、「止めない」の行き先が 2 つあるのが今回の話です。

## Child Workflow を選ぶ理由

[公式の Child Workflows のページ](https://docs.temporal.io/child-workflows)は、使う理由を 4 つ挙げています。別の Worker 群で処理する別サービスにする、履歴を分割する、リソース 1 つにつき Workflow を 1 つ割り当てて操作を直列化する（ホスト名を Workflow ID にする例が載っています）、Continue-As-New を繰り返す定期処理を親の履歴から切り離す、の 4 つです。

コードを整理したいだけなら使う理由はない、とも明記されていて、助言は「迷ったら Activity」です。Child Workflow は Activity より記録されるイベントが多いからです。

## 起動だけして手放す Child Workflow

[Go SDK のガイド](https://docs.temporal.io/develop/go/workflows/child-workflows)の「Async Child Workflows」によると、必要なものは 2 つです。

1. `ParentClosePolicy` を `PARENT_CLOSE_POLICY_ABANDON` にする。デフォルトは `TERMINATE` で、親が閉じると子は強制終了されます（[Parent Close Policy のページ](https://docs.temporal.io/parent-close-policy)）。
2. `ExecuteChildWorkflow` の戻り値に `GetChildWorkflowExecution().Get()` を呼び、子の開始を待ってから親を終える。

```go
func OrderWorkflow(ctx workflow.Context, p Params) (Result, error) {
	opts := workflow.ChildWorkflowOptions{
		WorkflowID:        "notify-" + p.OrderID,
		ParentClosePolicy: enums.PARENT_CLOSE_POLICY_ABANDON,
	}
	ctx = workflow.WithChildOptions(ctx, opts)

	f := workflow.ExecuteChildWorkflow(ctx, NotifyWorkflow, NotifyParams{OrderID: p.OrderID})

	// 子が開始されたことを履歴で確認してから抜ける
	var we workflow.Execution
	if err := f.GetChildWorkflowExecution().Get(ctx, &we); err != nil {
		return Result{}, err
	}
	return Result{NotifyID: we.ID}, nil
}
```

ガイドには、2 つ目を忘れて `ExecuteChildWorkflow` の直後に親が完了すると、子は起動しない、と書かれています。ABANDON を付けていても起動しません。親が短い Workflow ほど起きやすい形です。

親が Continue-As-New するときも同じ話です。[公式](https://docs.temporal.io/child-workflows)は、進行中の子は新しい Run に引き継がれないと書き、子の結果を待たない場合は Continue-As-New も含めて Parent Close Policy を考えるよう促しています。待たない子には ABANDON が要り、旧 Run の子の完了は新しい Run からは見えないので、知りたければ子から Signal を送るなどの経路を用意することになります。

数にも天井があります。公式は 1 つの親が起動する子を 1,000 個までとしていて、未完了の子の数は既定で 2,000 が上限です（[Workflow Execution limits](https://docs.temporal.io/workflow-execution/limits)）。通知を注文ごとに 1 つ起動する程度なら遠い数字ですが、親が 1 本で大量の子を撒く設計なら、親の履歴が先に膨らみます。

## Activity から起動する

もう一つは、Activity の中で Temporal のクライアントを使い、別の Workflow を普通に起動する方法です。公式ページにこの手順は載っていないので、以下は公式の記述から私が組み立てた考えです。実装するときは、小さく動かして挙動を見てください。

Child Workflow ではないので、起動された側は親から見て独立した Workflow です。親の終了やキャンセルの影響を受けませんし、ParentClosePolicy も開始待ちも要りません。親の履歴に残るのは Activity の記録だけで、Child Workflow より小さく済みます。親は Workflow 型を関数として参照せず、名前の文字列で起動できるので、通知側を別チームの別 Worker に分けたいときにも結合が薄くなります。

引き換えに、Activity は再試行されます。同じ Workflow を 2 回起動しないよう、Workflow ID を `"notify-" + orderID` のように決定的に付けておく必要があります。2 回目は「すでに起動済み」のエラーになるはずで、それを成功として扱う処理も要ります。

| 観点 | Child Workflow | Activity から起動 |
| --- | --- | --- |
| 親子関係 | ある | ない |
| 親が終了・キャンセルされたとき | Parent Close Policy で決まる | 影響しない |
| 親の履歴 | 子のイベントが残る | Activity の記録のみ |
| 重複起動の防止 | 子の Workflow ID | Workflow ID を決定的に付け、起動済みエラーを成功扱いにする |

## 使い分け

親の履歴に子の完了を残したい、親が止まったら子も止めたい、リソース単位の直列化に子の ID を使いたい、のどれかに当てはまるなら Child Workflow にします。当てはまらず、起動したあとは別の Workflow として独立して動いてほしいだけなら、Activity から起動します。親子関係を持たせたうえで ABANDON で寿命を切り離すと、Child Workflow の仕組みを使いながら、その中心である親子の結びつきを外すことになります。それなら最初から親子にしないほうが、あとで読む人に説明しなくて済むと私は思います。

## 出典

- [Child Workflows（Temporal Documentation）](https://docs.temporal.io/child-workflows)
- [Parent Close Policy（Temporal Documentation）](https://docs.temporal.io/parent-close-policy)
- [Child Workflows - Go SDK（Temporal Documentation）](https://docs.temporal.io/develop/go/workflows/child-workflows)
- [Workflow Execution limits（Temporal Documentation）](https://docs.temporal.io/workflow-execution/limits)
