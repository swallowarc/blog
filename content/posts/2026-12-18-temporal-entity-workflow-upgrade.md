---
title: "Temporalの常駐Workflowをどう更新するか ― Signal待ちのRunを新しいWorkerへ移す"
date: 2026-12-18T11:48:20+09:00
slug: "2026-12-18-temporal-entity-workflow-upgrade"
categories: ["新機能"]
tags: ["Temporal", "Worker Versioning"]
---
運用口座ごとに Entity Workflow が1つあって、入金などの Signal を受けて処理し、終わったら次の Signal を待つ。そういう常駐 Workflow を考えます。v1 で開始した Workflow が Signal 待ちで眠っている間に、処理手順を変えた v2 をデプロイしたら、その Workflow は次に起きたときどう動くのか。この記事ではこの口座 Workflow を最後まで使って、そこを整理します。

使う機能は2つです。Worker Versioning は、Workflow Task をどのバージョンの Worker に届けるかを Temporal Server 側で管理する機能です。Upgrade on Continue-as-New は、その上で「固定された Workflow を、Run の切れ目で新しい Worker バージョンに移す」オプションです。前者は 2026 年 3 月に GA、後者は同時に Public Preview として発表され（[公式ブログ](https://temporal.io/blog/ga-worker-versioning-public-preview-upgrade-on-continue-as-new)、[変更履歴](https://temporal.io/changelog/worker-versioning-continue-as-new-worker-controller)）、今も Public Preview です。Go SDK のコメントにも experimental と書かれています。

なお、この記事の Worker Versioning は現行の Worker Deployment Version のことで、デプロイ名と Build ID の組で1つのバージョンを表します。旧世代の Build ID ベースの手順は扱いません。

## Worker を入れ替えるだけだと何が困るのか

Worker は Workflow の状態を持ち続けているわけではありません。状態は Temporal Server に保存された Event History にあり、Worker は Workflow Task を受け取るたびに、必要なら History を頭から Replay して状態を再構築します。Signal 待ちのあいだも Run と History は Server に残っていて、Worker プロセスを再起動しても消えません。Worker を更新するだけなら、Workflow を消したり作り直したりする必要はありません。

困るのは、Replay するコードが History を書いたコードと違うときです。口座 Workflow の v1 は、入金 Signal を受けたら Activity A（台帳への記帳）を実行する作りだったとします。v2 で「記帳の前に Activity B（残高上限のチェック）を挟む」変更を入れました。v1 で記帳まで終えた Run を v2 の Worker が Replay すると、History には最初に A を実行した記録があるのに、コードは B を先に実行しようとします。Go SDK はこの種の食い違い（`ExecuteActivity` の追加・削除・順序変更など）を実行時にチェックして、nondeterminism エラーにします（[Go SDK のバージョニング](https://docs.temporal.io/develop/go/workflows/versioning)）。

従来の対処は、`workflow.GetVersion` で分岐を足す Patching でした。長く生きる Workflow だと分岐が積み上がります。Worker Versioning は、分岐を書く代わりに「その Run は v1 の Worker だけが処理する」ようにルーティングで解決する、という考え方です。

## 新しいコードにいつ移るのか

Worker Versioning では、Workflow Type ごとに Versioning Behavior を決めます。Pinned は開始したバージョンで最後まで処理される指定、Auto-Upgrade は新しいバージョンが Current（または Ramping）になるとそちらに移る指定です。どちらも、新規に開始する Workflow は Current か Ramping のバージョンで始まります（[Worker Versioning](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)）。この2つに「Pinned + Upgrade on Continue-as-New」を加えた3つを、口座 Workflow に当てはめて比べます。

| | v1 の既存 Run を処理する Worker | v2 へ移るタイミング | v2 に旧 Run の Replay 互換性が必要か |
|---|---|---|---|
| Pinned | v1 の Worker。Run が終わるまで | 移らない | 不要 |
| Auto-Upgrade | Target Version（v2）の Worker | Current を v2 にしたあと、Run が先に進むとき | 必要。`GetVersion` による Patching で保つ |
| Pinned + Upgrade on Continue-as-New | v1 の Worker。Run が切れるまで | Continue-as-New で次の Run を始めるとき | 不要。ただし入力の互換性が必要 |

Pinned のまま通常の Continue-as-New をした場合も、固定先は引き継がれます。公式の[概念ページ](https://docs.temporal.io/worker-versioning.md)には、元の Workflow が Pinned なら Continue-as-New の連鎖全体で Pinned のバージョンが継承される、とあります。Run が切れても v1 のままで、v2 には移れません。

Upgrade on Continue-as-New が Replay 互換性を要らなくできる理由は、Continue-as-New の性質にあります。Continue-as-New は、いまの Workflow Execution を正常終了させて新しい Run を始める仕組みです。Workflow ID は同じで、Run ID と Event History は新しくなります。次の Run に必要な状態は、Workflow の引数として自分で渡します（[Go SDK の Continue-as-New](https://docs.temporal.io/develop/go/workflows/continue-as-new)）。History を持ち越さないので、v2 は v1 の History を Replay せずに済みます。

あとは、Server が Workflow に「Target Version が変わった」と教えてくれます。Workflow はそれを見て Continue-as-New し、そのとき `InitialVersioningBehavior` で、新しい Run を Target Version で始めるよう指定します。

## v1 から v2 へ切り替える

流れは次のとおりです。追うのは、各時点でどちらの Worker が処理するかです。v2 を Current にした直後は何も起きません。既存の Run は固定されたまま v1 の Worker が処理し、動き出すのは次の Signal が届いたときです。

```mermaid
sequenceDiagram
    participant C as クライアント
    participant S as Temporal Server
    participant V1 as v1 の Worker
    participant V2 as v2 の Worker
    Note over S: Run 1 は v1 に固定されて Signal 待ち
    Note over S: v2 を Current にする
    C->>S: 入金の Signal
    S->>V1: Workflow Task（Run 1）
    V1->>S: 状態を引数にして Continue-as-New
    Note over S: Workflow ID は同じ、Run 2 が始まる
    S->>V2: Workflow Task（Run 2 の最初）
    V2->>S: 状態を受け取って Signal 待ち
```

### Worker の登録

v1 と v2 は同じ Worker Deployment の別バージョンとして登録します。違うのは Build ID だけです。

```go
w := worker.New(c, "account-queue", worker.Options{
	DeploymentOptions: worker.DeploymentOptions{
		UseVersioning: true,
		Version: worker.WorkerDeploymentVersion{
			DeploymentName: "account",
			BuildID:        "v2", // v1 のバイナリでは "v1"
		},
	},
})
w.RegisterWorkflowWithOptions(AccountWorkflow, workflow.RegisterOptions{
	VersioningBehavior: workflow.VersioningBehaviorPinned,
})
```

この形は [Go SDK の Worker のドキュメント](https://docs.temporal.io/develop/go/workers/run-worker-process)にあるものと同じです。Versioning を有効にしたうえで、Workflow に Versioning Behavior も `DefaultVersioningBehavior` も付けないと、登録時に失敗します。

v2 のバイナリでも Pinned で登録するのが大事です。Go SDK v1.53.0 のソースコメントによると、新しい Run の最初の Workflow Task が終わったあとは、Workflow を登録したときの Versioning Behavior に従います。`InitialVersioningBehavior` が効くのは最初のタスクだけで、そのあと Run 2 をどこに固定するかは、v2 のバイナリの登録内容が決めます。Pinned で登録してあれば、Run 2 は v2 に固定されます。

v2 を Current にするのは CLI です。

```sh
temporal worker deployment set-current-version --deployment-name account --build-id v2
```

[CLI のリファレンス](https://docs.temporal.io/cli/worker.md)にあるコマンドの形で、実行はしていません。Self-Hosted の最小バージョンは、公式の記載では Temporal CLI v1.4.1 です。

### Workflow 側

```go
func AccountWorkflow(ctx workflow.Context, in AccountInput) error {
	var st AccountState
	if in.State != nil {
		st = *in.State // 前の Run から引き継いだ状態
	}
	ch := workflow.GetSignalChannel(ctx, "deposit")
	for {
		var d Deposit
		ch.Receive(ctx, &d)
		st.Balance += d.Amount

		// 届いている Signal は取り切る
		for ch.ReceiveAsync(&d) {
			st.Balance += d.Amount
		}

		if workflow.GetInfo(ctx).GetTargetWorkerDeploymentVersionChanged() {
			// 実行中のハンドラがあれば終わるのを待つ
			if err := workflow.Await(ctx, func() bool {
				return workflow.AllHandlersFinished(ctx)
			}); err != nil {
				return err
			}
			return workflow.NewContinueAsNewErrorWithOptions(ctx,
				workflow.ContinueAsNewErrorOptions{
					InitialVersioningBehavior: workflow.ContinueAsNewVersioningBehaviorAutoUpgrade,
				},
				AccountWorkflow,
				AccountInput{State: &st},
			)
		}
	}
}
```

API 名は、公式の [Upgrade on Continue-as-New のページ](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/upgrade-on-continue-as-new)のサンプルと Go SDK のソースに合わせています。SDK は v1.53.0（2026-12-08 リリース）で、この形のコードをビルド（`go vet`）して通ることは確かめました。Temporal Server に繋いで動かしてはいないので、切り替えの挙動そのものは公式の説明に頼っています。公式は Upgrade on Continue-as-New の最小 SDK バージョンを書いていません。ソースを見ると、`GetTargetWorkerDeploymentVersionChanged` と `InitialVersioningBehavior` は v1.40.0 には無く、v1.41.0 にはあります。

`InitialVersioningBehavior` を指定しないと、Go SDK のコメントでは、元の Workflow が Pinned なら新しい Run も同じ Build ID に Pinned で始まります。つまり指定を忘れると、Continue-as-New しても v1 に居続けます。

## 運用でつまずきやすいところ

### デプロイしても Signal 待ちの Workflow は起きない

公式の制限事項に「Lazy moving only」とあります。Workflow は Workflow Task を実行して初めて Target Version が変わったという情報を受け取るので、眠っている Workflow は自分から気づけません。起こしたいなら Signal を送る、とも書かれています。

フラグが更新されるのは各 Workflow Task の完了ごとです。Signal で起きたそのタスクで新しい値が見えるのか、次のタスクからなのかは、読んだ資料では判断できませんでした。公式のサンプルは、短い Sleep で Workflow Task を起こしてからフラグを見ています。上のコードは判定がループの中にあるので、見えなければ次に起きたときに拾います。ただ、たまにしか Signal が来ない口座だと、切り替わりが何日も先になりえます。

だから切り替えをいつ起こすかは、デプロイの前に決めておきたいところです。デプロイ後に全口座へ Signal を一斉に送る、定期的に起きるタイマーを入れておく、など。決めておかないと、v1 の Worker を止められない期間が延びます。

### 新しい Run の入力は新しい Worker が読める形で

Run 2 の引数は v1 のコードが作り、v2 のコードが読みます。公式は、互換性がないと新しい Run が最初の Workflow Task で失敗しうる、と注意しています。Go SDK の[メッセージパッシングのページ](https://docs.temporal.io/develop/go/workflows/message-passing)は、引数を複数並べず1つの構造体にして、フィールドを足せるようにしておくことを勧めています。口座の例なら、`AccountInput` はフィールドを足すだけにして、既存フィールドの意味や型は変えないのが無難です。v2 を戻して v1 に切り替えることもあるので、そのときは v1 が v2 の書いたデータを読みます。ここは私の想像ですが、戻す可能性があるなら考えておいたほうがいいと思います。

切り替え直前の Signal と Update も扱いを決めておきます。同じページに、Continue-as-New の前に Signal チャネルを非同期で取り切らないと Signal が失われる、とあります。上のコードの `ReceiveAsync` のループはそのためです。Update は Update ハンドラの中から Continue-as-New できないので、メインの Workflow で `AllHandlersFinished` を待ってから返します。取り切ったあと、Continue-as-New が確定するまでの間に届いた Signal をどうするかは、読んだ資料に書かれていません。取りこぼしが許されないなら、送り手側で冪等な再送ができるようにしておくと安心です。

### 旧 Worker はいつ止めていいか

v1 の Worker は、v1 に固定された Run が残っている間は動かし続けます。公式の状態の定義では、Current でも Ramping でもなくなったバージョンは Draining になり、固定された Workflow がすべて閉じると Drained になります。状態は定期的に更新されるので、固定された Workflow が無いのに少しのあいだ Draining のままのことがあります。Drained になったあとも、保持期間内の閉じた Workflow に Query が来ると、そのバージョンの Worker が起きていればコードが再実行されます。状況はこのコマンドで見られます（実行はしていません）。

```sh
temporal worker deployment describe-version --deployment-name account --build-id v1
```

口座 Workflow だと、v1 が Drained になるのは全口座が v2 に移ったあとです。動かない口座が1つでも残っていれば、v1 は Draining のままです。切り替えをいつ起こすかの決めごとは、旧 Worker をいつ止められるかを決めることでもあります。バージョンの削除は、Current でも Ramping でもなく、ポーラーがおらず、Draining でないことが条件です（`--skip-drainage` で飛ばせます）。

### すでに動いている Run に移行処理がない場合

最初から Continue-as-New の判定を入れてある Workflow なら、ここまでの話がそのまま使えます。問題は、v1 で動いている Run に判定が無い場合です。v1 のコードは変えられないので、その Run は自分では Continue-as-New しません。

公式には、Pinned の Workflow を別のバージョンへ動かす `temporal workflow update-options`（バージョンの上書き）があります（[CLI のリファレンス](https://docs.temporal.io/cli/workflow#update-options)）。ただ、これで Run を v2 に動かすと、v2 の Worker が v1 の History を Replay することになり、「Replay 互換性が要らない」という Pinned の利点がなくなります。v2 に足す移行処理は、`GetVersion` で守る必要があります。

しかも、判定を `GetVersion` で囲んでループの中に置くだけでは足りないと思います。公式によると、同じ変更 ID の `GetVersion` は Run の中で常に同じ値を返します。過去のイテレーションを Replay した時点で DefaultVersion が確定すると、その後の新しいイテレーションでも判定が有効にならない、というのが私の読みです。試してはいません。代わりに、移行用の新しい Signal を用意して、それを受けたときだけ Continue-as-New する形を考えています。History にある既存のイベントとぶつからないので、Replay を壊しにくいはずです。こちらも試していません。どの形にするにしても、実際の History を使った Replay テストをかけてからデプロイするのが前提です（公式も Replay Testing を勧めています）。

## 自分の Workflow にどの方法が合うか

最初に確認したいのは、同じ Run のまま新しいコードに移る必要があるかどうかです。History 全体が必要な Workflow、たとえば公式の表で Compliance audit に挙がっているようなものなら、Auto-Upgrade と Patching になります。

次に、Run の区切りで状態を渡せるかどうか。口座 Workflow のように、必要なのが残高などの状態だけで History そのものではないなら、Pinned と Upgrade on Continue-as-New が合います。Patching の代わりに、入力の互換性と、眠っている Run を起こす仕組みを自分で持つことになります。まだ Public Preview なので、その点も頭に置いておいてください。Run が短くて次のデプロイまでに終わるなら、Pinned だけで足ります。

提供状況は次のとおりです。Worker Versioning は GA で、Self-Hosted の最小バージョンは Temporal Server v1.29.1、CLI v1.4.1、UI v2.38.0、Go SDK v1.35.0 と公式に書かれています。Upgrade on Continue-as-New は Public Preview で、Temporal Cloud と Self-Hosted で要件が違うか、Server の最小バージョンがあるかは、読んだ資料には書かれていませんでした。Self-Hosted で使うなら、Server のバージョンを確かめてからにしてください。

## 出典

- [Worker Versioning](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)
- [Upgrade on Continue-as-New](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/upgrade-on-continue-as-new)
- [Worker Versioning の概念（Pinned、Auto-Upgrade、Drained、継承規則）](https://docs.temporal.io/worker-versioning.md)
- [Versioning - Go SDK](https://docs.temporal.io/develop/go/workflows/versioning)
- [Continue-As-New - Go SDK](https://docs.temporal.io/develop/go/workflows/continue-as-new)
- [Workflow message passing - Go SDK](https://docs.temporal.io/develop/go/workflows/message-passing)
- [Run a Worker - Go SDK](https://docs.temporal.io/develop/go/workers/run-worker-process)
- [Temporal CLI の worker コマンド](https://docs.temporal.io/cli/worker.md)
- [Temporal CLI の workflow コマンド](https://docs.temporal.io/cli/workflow#update-options)
- [GA と Public Preview の発表ブログ](https://temporal.io/blog/ga-worker-versioning-public-preview-upgrade-on-continue-as-new)
- [変更履歴](https://temporal.io/changelog/worker-versioning-continue-as-new-worker-controller)
- [Go SDK v1.53.0 のソース](https://github.com/temporalio/sdk-go/blob/v1.53.0/internal/workflow.go)
