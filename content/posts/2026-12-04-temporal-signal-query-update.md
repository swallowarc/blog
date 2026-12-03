---
title: "Temporal の Signal・Query・Update をどう使い分けるか（Go SDK）"
date: 2026-12-04T00:29:10+09:00
slug: "2026-12-04-temporal-signal-query-update"
categories: ["tips"]
tags: ["Temporal", "Go"]
aliases: ["/posts/2026-11-27-temporal-signal-or-update/"]
---
Signal で値を送ったあと、反映されたかどうかを Query でポーリングして確かめているなら、それは Update の出番かもしれません。逆に、何でも Update にすると、今度は件数の上限に当たります。公式ドキュメントと Temporal 社のブログ、Go SDK のコードをもとに、Signal・Query・Update が何を待って返るのか、履歴に何が残るのか、どこで詰まるのかを並べます。

大まかには、結果やエラー、事前検証が要るなら Update、送りっぱなしでよくて件数が多いなら Signal、読むだけなら Query です。

## 3 つの違い

[公式の概説](https://docs.temporal.io/encyclopedia/application-message-passing)は、Query を読み取り（待ち合わせはできない）、Signal を非同期の書き込み（結果もエラーも待てない）、Update を同期的で追跡できる書き込み、と整理しています。Go SDK のガイドの記述も合わせると、挙動はこうなります。

| | Signal | Query | Update |
|---|---|---|---|
| 呼び出しが返るタイミング | サーバーが受理した時点。Workflow への配送は待たない | Worker が結果を返したとき | 指定した段階（Accepted か Completed）まで |
| Event History | `WorkflowExecutionSignaled` が残る | 何も残らない | 受理されると Accepted と Completed が残る。validator で弾くと残らない |
| 終了済みの Workflow | 送れない | 保持期間内なら可（Terminate されたものは不可） | 送れない（実行中に終わると "workflow execution already completed" のエラー） |
| Worker が止まっているとき | 受理される | `FAILED_PRECONDITION` のエラー | SDK が context のキャンセルまでリトライする |
| ハンドラ内でできること | 状態変更、Activity など | 読むだけ。Activity などの非同期処理は不可 | 状態変更、Activity、Child Workflow、タイマー、`workflow.Await` |
| 結果の戻り | なし | あり | あり（エラーも） |

Worker が止まっているときの Update は、呼び出し側が待ち続けることになります。タイムアウト付きの context を渡しておくのが前提です。デプロイ中に Webhook を取りこぼしたくないような入口なら、Worker がいなくても受理される Signal のほうが安全です。

```mermaid
flowchart TD
    A["Workflow に何かしたい"] --> B{"状態を変える?"}
    B -- "いいえ" --> C["Query"]
    B -- "はい" --> D{"結果・エラー・事前検証が要る?"}
    D -- "はい" --> E{"Worker 停止中も受け付けたい、<br/>または高頻度?"}
    D -- "いいえ" --> F["Signal"]
    E -- "はい" --> G["Signal + 必要なら Query で確認"]
    E -- "いいえ" --> H["Update"]
```

公式の比較表では、Signal を選ぶ理由として「結果や例外が要らない」「Worker の可用性に依存したくない」「1 Workflow が同時に処理する件数を絞りたくない」、Update を選ぶ理由として「完了を追跡したい」「結果や例外が要る」「履歴に入れる前に検証したい」が挙がっています。

利用例を挙げると、承認フローで「承認された」を伝えるだけなら Signal です。ただ「その申請はもう取り下げられています」を画面に返したいなら Update になります。進捗表示は Query で、履歴が増えず、完了後の Workflow にも聞けます。「ある状態になるまで待ってから読む」は、Query のポーリングでも Update でもできます。公式は Update のほうが効率もレイテンシも良いが、履歴にエントリが増える、と書いています。

レイテンシについては、Temporal 社の [Update GA のブログ](https://temporal.io/blog/announcing-a-new-operation-workflow-update)に計測があります。Signal 単体は Update よりレイテンシが低く、結果を受け取りたいときは Signal + Query のポーリングより Update のほうが速い、という内容です。グラフの数値は画像で、私は読めていません。

## Go でのコード

[公式の Go SDK ガイド](https://docs.temporal.io/develop/go/message-passing)のサンプルを短くしたものです。この環境には Go が入っておらず、動かして確かめていません。

### Workflow 側：Query と Update

```go
func GreetingWorkflow(ctx workflow.Context) (string, error) {
	language := English
	greeting := map[Language]string{English: "Hello", Chinese: "你好，世界"}

	// Query: 読むだけ。状態を変えない
	_ = workflow.SetQueryHandler(ctx, GetLanguagesQuery,
		func(in GetLanguagesInput) ([]Language, error) {
			return slices.Sorted(maps.Keys(greeting)), nil
		})

	// Update: 状態を変えて値を返せる。Validator で事前に弾ける
	_ = workflow.SetUpdateHandlerWithOptions(ctx, SetLanguageUpdate,
		func(ctx workflow.Context, newLang Language) (Language, error) {
			prev := language
			language = newLang
			return prev, nil
		},
		workflow.UpdateHandlerOptions{
			Validator: func(ctx workflow.Context, newLang Language) error {
				if _, ok := greeting[newLang]; !ok {
					return fmt.Errorf("%s unsupported language", newLang)
				}
				return nil
			},
		})
	// ...
}
```

Validator がエラーを返すか panic すると、Update は拒否されます。History に Accepted は書かれず、呼び出し側には "Update failed" のエラーが返ります。Validator を置かなければ、Update は常に受理されます。

### Workflow 側：Signal

Signal はチャネルから受け取ります。Workflow を進めながら受け取り続けるなら、ゴルーチンで読みます。

```go
signalChan := workflow.GetSignalChannel(ctx, "your-signal-name")
workflow.Go(ctx, func(ctx workflow.Context) {
	for {
		var s MySignal
		signalChan.Receive(ctx, &s)
		handle(s)
	}
})
```

### クライアント側

```go
// Signal: 受理されたら返る
err := c.SignalWorkflow(ctx, wfID, "", ApproveSignal, ApproveInput{Name: "a"})

// Query
val, err := c.QueryWorkflow(ctx, wfID, "", GetLanguagesQuery, GetLanguagesInput{})

// Update: WaitForStage は必須
ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
defer cancel()
h, err := c.UpdateWorkflow(ctx, client.UpdateWorkflowOptions{
	WorkflowID:   wfID,
	UpdateName:   SetLanguageUpdate,
	WaitForStage: client.WorkflowUpdateStageCompleted,
	Args:         []interface{}{Chinese},
})
var prev Language
err = h.Get(ctx, &prev)
```

`WaitForStage` は `WorkflowUpdateStageAccepted` か `WorkflowUpdateStageCompleted` です。Accepted は Validator を通って受理された時点で、Completed はハンドラが終わった時点です。Accepted で返ってきて、あとで `h.Get` で結果を取ることもできます。HTTP リクエストを開いたままにせずに済むので、長い処理を載せるならこちらが向いていると思います。

HTTP API から Update を呼ぶなら、Validator のエラーは 4xx、タイムアウトは 5xx に対応させるのが自然だと思います。

### 通しの例：承認を Update で受ける

ここまでのサンプルはハンドラの登録だけなので、登録から終了までを通した形も載せます。承認を Update で受ける Workflow で、これもガイドのサンプルを縮めたものです。

```go
func ApprovalWorkflow(ctx workflow.Context) (string, error) {
	var approver string
	approved := false

	err := workflow.SetUpdateHandlerWithOptions(ctx, "approve",
		func(ctx workflow.Context, name string) (string, error) {
			approver, approved = name, true
			return "approved by " + name, nil
		},
		workflow.UpdateHandlerOptions{
			Validator: func(ctx workflow.Context, name string) error {
				if name == "" {
					return fmt.Errorf("approver name is required")
				}
				return nil
			},
		})
	if err != nil {
		return "", err
	}

	if err := workflow.Await(ctx, func() bool { return approved }); err != nil {
		return "", err
	}
	if err := workflow.Await(ctx, func() bool {
		return workflow.AllHandlersFinished(ctx)
	}); err != nil {
		return "", err
	}
	return approver, nil
}
```

承認が届くまで `workflow.Await` で待ち、return の前に `AllHandlersFinished` を待っています。後者が要る理由は、あとの「終わる前にハンドラと Signal を片付ける」に書きます。

## Workflow があるか分からないとき

入口として、Signal-With-Start と Update-With-Start があります（[Sending Messages](https://docs.temporal.io/sending-messages)）。Signal-With-Start は、同じ ID で動いている Workflow があれば Signal を送り、なければ開始して送ります。

Update-With-Start は Update を送り、必要なら Workflow を開始します。`WorkflowIDConflictPolicy` の指定が必須で、公式は 2 つの使い方を挙げています。

- Lazy Initialization: カートのように、あれば更新、なければ作ってから更新する。`USE_EXISTING` を使う
- Early Return: 決済のように、検証結果だけ同期で返し、Workflow 自体はバックグラウンドで続ける。`FAIL` と一意な Update ID を使えば、既存の Workflow を再利用しないことを保証できる

どちらも Go では同じ API で、違いは `WorkflowIDConflictPolicy` と、`WaitForStage` に何を選ぶかです。カートの Lazy Initialization はこう書けます。

```go
startOp := c.NewWithStartWorkflowOperation(
	client.StartWorkflowOptions{
		ID:                       "cart-123",
		TaskQueue:                "cart",
		WorkflowIDConflictPolicy: enumspb.WORKFLOW_ID_CONFLICT_POLICY_USE_EXISTING,
	}, CartWorkflow)

h, err := c.UpdateWithStartWorkflow(ctx, client.UpdateWithStartWorkflowOptions{
	StartWorkflowOperation: startOp,
	UpdateOptions: client.UpdateWorkflowOptions{
		UpdateName:   AddItemUpdate,
		WaitForStage: client.WorkflowUpdateStageCompleted,
		Args:         []interface{}{item},
	},
})
```

Early Return にするなら、`WorkflowIDConflictPolicy` を `WORKFLOW_ID_CONFLICT_POLICY_FAIL` に変え、Update ID を一意にします。Workflow は最初の Update のあとも動き続けます。

Signal-With-Start とは違い、Update-With-Start はアトミックではありません。Worker がいないなどで Update を届けられなくても、Workflow Execution は開始されます。SDK はリトライしますが、Update の成功は保証されません。Go のガイドは、`USE_EXISTING` と冪等な Update ハンドラを組み合わせ、クライアントが落ちても再実行できるようにすることを勧めています。`WithStartWorkflowOperation` は 1 回しか使えず、使い回すとエラーになるので、リトライのたびに作り直します。

Update ID は重複の判定にも使われます。Update-With-Start では、同じ Update ID の Update が最新の Run にあれば、`WorkflowIDConflictPolicy` に関係なくそれにアタッチされます。Workflow が終了済みなら、Update が完了していた場合だけアタッチされます。

## 運用で当たる制限と落とし穴

### 件数の上限

[Temporal Cloud の制限ページ](https://docs.temporal.io/evaluate/cloud/limits)の値です。

- Signal: 1 Workflow Execution あたり 10,000 件まで。超えると処理されません。継続的な流量は 1 秒あたり 5 件以下が目安で、多いなら 1 つの Signal にまとめるか、Workflow を分けるよう書かれています
- Update: 同時に実行中のものが 10 件、履歴に残る合計が 2,000 件まで

1 本の長命な Workflow に毎秒数件の更新が来るなら Signal、人間や API の操作が 1 件ずつ結果付きで来るなら Update、という見当になります。セルフホストの既定値は別ページ（Self-Hosted Defaults）にあり、そちらは読んでいません。自前のサーバーなら、Cloud の値をそのまま当てはめないでください。

### Update ハンドラは並行して走る

ハンドラはブロックできます（Activity、タイマー、`workflow.Await` など）。その間、メインの Workflow 関数や他のハンドラが同時に進みます。ガイドには、ハンドラ内で Activity の結果を `x` に入れ、Sleep のあとで `y` に入れる処理が 2 つ並行すると、`x` と `y` が別々の呼び出し由来になってしまう例があります。対策は `workflow.Mutex` です。

```go
mutex := workflow.NewMutex(ctx)
_ = workflow.SetUpdateHandler(ctx, "SafeUpdateHandler",
	func(ctx workflow.Context) error {
		if err := mutex.Lock(ctx); err != nil {
			return err
		}
		defer mutex.Unlock()
		// ここは同時に 1 つのハンドラしか入らない
		return nil
	})
```

Signal をチャネルで 1 件ずつ受ける書き方なら、処理が順に進むので、この問題は起きにくくなります。ハンドラの形を選ぶと、排他を自分で書くことになります。

### 終わる前にハンドラと Signal を片付ける

メイン関数が終了したり Continue-As-New したりしたときにハンドラが実行中だと、そのクライアントには "workflow execution already completed" のエラーが返ります。ガイドは、終了の前に次を置くよう勧めています。

```go
if err := workflow.Await(ctx, func() bool {
	return workflow.AllHandlersFinished(ctx)
}); err != nil {
	return err
}
```

Signal は、終了や Continue-As-New の前にチャネルを非同期に drain しないと失われます。

```go
for {
	var id int
	if !ch.ReceiveAsync(&id) {
		break
	}
	handle(id)
}
```

Continue-As-New は Update ハンドラの中からは使えず、メイン関数から行います。Continue-As-New をまたぐ重複排除には、`workflow.GetCurrentUpdateInfo` で取れる Update ID を使えるとガイドにあります。

### ハンドラのバグで Workflow Task が失敗し続けるとき

受理の前か後かで、呼び出し側に見える結果が変わります。受理前の Update には `FAILED_PRECONDITION` が返ります。受理後の Update は永続化されているので、修正をデプロイしたあとに handle から結果を取れる、とガイドにあります。

### 起動直後の登録順

ハンドラを登録する前に届いたメッセージは SDK がバッファします。なので、初期化が終わってから `SetUpdateHandler` や `GetSignalChannel` を呼ぶのが安全です。ただし `SetUpdateHandler` を呼んだ時点で、バッファされた Update のハンドラが即座に走るので、種類の違うメッセージ間で順序が入れ替わることがあります。

## 出典

- [Temporal Workflow message passing - Signals, Queries, & Updates](https://docs.temporal.io/encyclopedia/application-message-passing)
- [Workflow message passing - Go SDK](https://docs.temporal.io/develop/go/message-passing)
- [Sending Signals, Queries, & Updates](https://docs.temporal.io/sending-messages)
- [Announcing a new operation: Workflow Update](https://temporal.io/blog/announcing-a-new-operation-workflow-update)
- [Safe and scalable signal handling in Temporal Workflows](https://temporal.io/blog/robust-message-handlers)
- [System limits（Temporal Cloud）](https://docs.temporal.io/evaluate/cloud/limits)
