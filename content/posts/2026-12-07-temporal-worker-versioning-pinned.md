---
title: "Temporal の Worker Versioning で、実行中のワークフローを古いコードのまま完走させる"
date: 2026-12-07T12:02:31+09:00
slug: "2026-12-07-temporal-worker-versioning-pinned"
categories: ["tips"]
tags: ["Temporal", "Worker Versioning"]
---
ワークフローのコードを直すたびに `workflow.GetVersion` や patch を足して、全部の実行が終わったころに消す。この作業をやめたくて Worker Versioning を調べました。Pinned を指定すると、実行中のワークフローは始まったビルドのまま完走するので、パッチは要らなくなります。その代わりに増えるのは、古いビルドをいつ止められるかの管理と、不具合のあるビルドに固定されたときの復旧、長く動く実行の移行です。以下はこの三つの扱い方です。

## Pinned だとなぜパッチが要らないのか

Go で Pinned にするには、ワークフローを登録するときに指定します。[公式の手順](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/roll-out-and-pin)にある書き方です。

```go
w.RegisterWorkflowWithOptions(OrderProcessing, workflow.RegisterOptions{
    VersioningBehavior: workflow.VersioningBehaviorPinned,
})
```

Pinned のワークフローは、始まったビルドのワーカーだけで最後まで実行されます。replay もそのビルドの上で行われるので、コードを非決定的に変えても壊れません。公式は「Pinned Workflows don't need to be patched」と書いています。

前提は二つあります。

- ワーカーをその場で入れ替える rolling deploy ではなく、古いビルドを動かしたまま新しいビルドを並べる rainbow deployment にすること。[公式](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)は、rolling deploy は Worker Versioning と両立しないと書いています。Kubernetes なら、公式が案内している [Temporal Worker Controller](https://docs.temporal.io/production-deployment/worker-deployments/kubernetes-controller) でこの並べ方を自動化できるそうです。
- バージョンが揃っていること。Go SDK は v1.35.0 以上、セルフホストならサーバー v1.29.1 以上、CLI v1.4.1 以上です。

新しいビルドを流すのは CLI です。`temporal worker deployment set-ramping-version` で割合を決めて流し、問題なければ `set-current-version` で切り替えます。新規の実行が始まるのは、Pinned でも Auto-Upgrade でも、Current か Ramping のバージョンだけです。切り替えたあとの古いバージョンは、Pinned の実行が残っている間 Draining になり、全部閉じると Drained になります。ワーカーを止めてよいのは Drained になってからです。

## 使い分けは「実行時間とデプロイ間隔」で決まる

Pinned の落とし穴は、実行が終わらない限り古いバージョンが Draining のまま残ることです。ワーカーの Pod も残り続けます。公式の[判断表](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning#choosing-behavior)を図にするとこうなります。

```mermaid
flowchart TD
    A["ワークフローの実行時間は?"] --> B["次のデプロイまでに終わる"]
    A --> C["数回のデプロイをまたぐ"]
    A --> D["数週間から数年"]
    B --> E["Pinned"]
    C --> F["Auto-Upgrade とパッチ"]
    D --> G{"Continue-as-New を使う?"}
    G -->|"使う"| H["Pinned と CaN での更新"]
    G -->|"使わない"| F
```

公式の例では、注文処理（数分）は Pinned、請求の定期処理（数日）は Auto-Upgrade、数か月続くエンティティ型や AI エージェント型は Pinned と CaN での更新です。全履歴が要る監査系のように CaN できないものは、Auto-Upgrade とパッチになります。

私は、迷ったときの基準は「そのワークフロー型の最長の実行が、旧バージョンを何世代残しても許せる期間に収まるか」だと思います。バージョンの数にも上限があります。Temporal Cloud の設定では 1 デプロイメントあたり 100 で、101 個目を出すには、drained で poller のいない古いバージョンが 1 つ消せる必要があります（[公式](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/sunset-and-gc#garbage-collection)）。古いワーカーの片付けも、デプロイのパイプラインに入れておく必要があります。

## 不具合のあるビルドに乗ってしまったとき

Pinned は、不具合のあるビルドにも固定されます。公式には[復旧の手順書](https://docs.temporal.io/production-deployment/worker-deployments/recover-pinned-workflows)があります。最初にやるのは、新規の流入を止めることです。Ramping なら割合を 0 に、Current になっていたら前のビルドに戻します。そのあと、`TemporalWorkerDeploymentVersion` と `TemporalReportedProblems` の検索属性で影響を受けた実行を探し、状態に応じて手を選びます。

```mermaid
flowchart TD
    A["新規の流入を止める"] --> B{"実行の状態は?"}
    B -->|"閉じている"| C["前の良いビルドへ Reset-with-Move<br/>FirstWorkflowTask"]
    B -->|"Task がリトライ中で状態は無事"| D{"最初からやり直しても安全?"}
    B -->|"状態が壊れた"| G["新ビルドへ Reset-with-Move<br/>LastWorkflowTask"]
    D -->|"安全"| E["前の良いビルドへ Reset-with-Move<br/>FirstWorkflowTask"]
    D -->|"安全でない"| F["新ビルドへ Versioning Override<br/>temporal workflow update-options"]
```

注意点が二つあります。

一つは、Override や LastWorkflowTask で新ビルドへ移す場合、そのビルドが古い履歴を replay できなければならないことです。公式は、ここではパッチが必要になりうると書いています。パッチが不要なのは、同じビルドで完走させるときだけです。

もう一つは、閉じたワークフローへの Reset-with-Move が冪等ではないことです。同じコマンドをもう一度打つと、同じ対象をまたリセットして新しい実行を作ってしまいます。一方、Running の実行を対象にした `update-options` や Reset-with-Move は、移した実行が検索条件に当たらなくなるので、繰り返し流してかまいません。Visibility は結果整合なので、公式は Running 向けのコマンドを旧バージョンが Drained になるまで繰り返し、そのあとで閉じたもの向けのコマンドを 1 回だけ流すよう書いています。

## 間違って Pinned にした長寿命ワークフロー

長く動く型を Pinned にしてしまったとき、別のビルドに移しても、次のビルドで同じ問題が起きるだけです。公式は、そういうときは Auto-Upgrade に切り替えるよう書いています。

```sh
temporal workflow update-options \
  --query="WorkflowType='$WORKFLOW_TYPE' AND TemporalWorkerDeploymentVersion='$DEPLOYMENT:$OLD_BUILD'" \
  --versioning-override-behavior auto_upgrade
```

切り替えた実行は、Target Version（Current か Ramping）で動き出します。Target が元の Pinned 先と違えば、そのビルドで replay できなければならないので、パッチが必要になります。drain は進みますが、パッチの管理も戻ってきます。

## Continue-as-New のところで新しいバージョンに移る

数か月動くワークフローを Pinned のままにしつつ、定期的に新しいビルドへ移したい場合は、[Continue-as-New での更新](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/upgrade-on-continue-as-new)を使います。Public Preview で、SDK 側の実験的なオプションとされています。

1 回の実行は Pinned のままなので、実行中にパッチは要りません。サーバーが Target Version の変化を教えてくれて、ワークフローが CaN するときに、新しい実行を Target Version で始められます。公式の Go のサンプルを短くすると、こうなります。

```go
info := workflow.GetInfo(ctx)
if info.GetTargetWorkerDeploymentVersionChanged() {
    return "", workflow.NewContinueAsNewErrorWithOptions(
        ctx,
        workflow.ContinueAsNewErrorOptions{
            InitialVersioningBehavior: workflow.ContinueAsNewVersioningBehaviorAutoUpgrade,
        },
        "ContinueAsNewWithVersionUpgrade", attempt+1,
    )
}
```

公式のサンプルは、フラグを更新させるために 10 ミリ秒のスリープを回しています。テスト用のワークフローだからで、公式自身が、普段から Workflow Task が動くワークフローなら不要で、Update を受ける前や Activity、子ワークフローを始める前に見ればよいと書いています。履歴サイズを見て CaN するか決めている箇所に、このフラグの判定を足すのが素直だと思います。なお、この記事のコードと CLI は公式の記述を写したもので、手元では動かしていません。

制約は二つです。

- 通知は Workflow Task が動いたときにしか届かない（lazy）。寝ているワークフローには届かないので、起こしたければ Signal を送る
- 前のバージョンが渡す入力と、新しいバージョンの定義が互換でなければならない。非互換だと、新しい実行の最初の Workflow Task で失敗しうる

入力の互換性は、パッチがなくなる代わりに気にすることになる点です。入力の構造体にはフィールドの追加だけをする、というルールをチームで決めておくのが現実的だと思います。

## 出典

- [Worker Versioning（本番運用）](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning)
- [Roll out and pin Workflows](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/roll-out-and-pin)
- [Upgrade on Continue-as-New](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/upgrade-on-continue-as-new)
- [Recover pinned Workflows after a bad rollout](https://docs.temporal.io/production-deployment/worker-deployments/recover-pinned-workflows)
- [Sunset and garbage collection](https://docs.temporal.io/production-deployment/worker-deployments/worker-versioning/sunset-and-gc)
- [Worker Versioning の概念](https://docs.temporal.io/worker-versioning)
