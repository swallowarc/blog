---
title: "Kubernetes CronJob の実行が重なる・抜けるときに見る 2 つの設定"
date: 2026-12-23T12:02:05+09:00
slug: "2026-12-23-cronjob-concurrency-and-deadline"
categories: ["tips"]
tags: ["Kubernetes", "CronJob"]
---
毎分動く CronJob があって、コントローラが 2 時間ほど止まったとします。復旧したあと、止まっていた間の分を取り戻すでしょうか。答えは `startingDeadlineSeconds` を設定しているかどうかで変わります。未設定だと、再開しないことがあります。

[公式ドキュメント](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)の例がちょうどこの場面です。毎分実行で、コントローラが 08:29 から 10:21 まで止まっていた場合の話です。

```mermaid
sequenceDiagram
    participant C as コントローラ
    participant J as CronJob
    Note over C: 08:29 停止
    Note over J: 08:30 から毎分の予定が溜まる
    Note over C: 10:21 復旧
    C->>J: 未設定なら最後の実行以降を数える
    Note over J: 約 110 回で 100 回超え。起動しない
    C->>J: 200 秒設定なら直近 200 秒だけ数える
    Note over J: 3 回。10:22 に起動
```

未設定の場合、コントローラは最後にスケジュールした時刻から今までの取りこぼしを数え、100 回を超えると Job を起動せず `too many missed start times` というエラーをログに出します。設定した場合は、直近の `startingDeadlineSeconds` 秒の間の取りこぼしだけを数えます。つまりこのフィールドは「どこまで遅れて始めてよいか」に加えて、「取りこぼしをどこから数えるか」も決めています。未設定のほうが何でも追いつきそうに見えますが、実際は長い停止に弱いほうです。公式は「未設定で `Allow` なら Job は少なくとも 1 回は動く」とも書いていて、再開しないのは、未設定のうち `Forbid` などで取りこぼしが溜まる場合や、長く止まった場合の話と読めます。

## concurrencyPolicy は「前の Job が残っているとき」

- `Allow`（既定）: 重なって動くのを許す
- `Forbid`: 前の Job が終わっていなければ、今回をスキップする
- `Replace`: 実行中の Job を新しい Job に置き換える

[API リファレンス](https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/cron-job-v1/)は Replace を「実行中の Job をキャンセルして置き換える」と説明しています。途中で打ち切られるので、Go のプログラムなら SIGTERM を受けて後始末できるようにしておく必要があります。

選び方は、二重に動いて困るかどうかから決めるのがよいと私は考えています。

```mermaid
flowchart TD
  A["二重に動いても問題ない?"] -->|はい| B["Allow"]
  A -->|いいえ| C["古い実行は捨ててよい?"]
  C -->|はい| D["Replace"]
  C -->|いいえ| E["Forbid"]
```

外部システムへの同期や請求の集計は `Forbid`。最新の状態だけに意味があり、途中で止めても再開できるキャッシュの再構築などなら `Replace`。`Allow` は、実行時間が間隔を超えたときに Job が溜まり続けるので、実行時間に余裕があるものに限ります。また、この設定が効くのは同じ CronJob が作った Job だけです。別の CronJob が同じテーブルを触る場合は守ってくれません。

## Forbid のスキップも「取りこぼし」に数えられる

公式は、`Forbid` で前の Job が走っていたためにスキップした回も取りこぼしに数えると書いています。さらに、前の Job が終わったあとも `startingDeadlineSeconds` が考慮され、新しい Job が起動することがあるとも書いています。

ここから言えるのは次の 2 点です。

- 長引いた Job が終わった直後に、遅れた回が起動する可能性がある。深夜 2 時のバッチが朝 9 時まで長引けば、9 時に 2 時の回が始まりうる。遅れてもよくない集計なら、`startingDeadlineSeconds` を短めに置けば、古い回は飛ばせる。
- 毎分のような短い間隔で 1 回の Job が 100 分を超えると、期限が未設定のままでは、終了後に `too many missed start times` になりうる。

どちらも公式の記述を組み合わせた私の推測で、実際にクラスタで動かしては確かめていません。長い Job を意図的に流して観察するまでは、本番設定の根拠にしないほうがよさそうです。

どちらの場合も、`startingDeadlineSeconds` には「その回を遅れて走らせて意味がある時間」を入れます。日次のバックアップなら数時間、毎分の同期なら 1 回分の間隔くらいです。

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: nightly-sync
spec:
  schedule: "0 2 * * *"
  timeZone: "Asia/Tokyo"
  concurrencyPolicy: Forbid
  startingDeadlineSeconds: 3600
  jobTemplate:
    spec:
      template:
        spec:
          restartPolicy: OnFailure
          containers:
            - name: sync
              image: example/sync:latest
```

## ほかの制約

- `startingDeadlineSeconds` が 10 秒未満だと、スケジュールされないことがあります。コントローラの確認間隔が 10 秒だからです。
- `suspend: true` の間に過ぎた回も取りこぼしです。期限が未設定のまま `false` に戻すと、取りこぼした回がすぐ起動します。
- Job が 2 重に作られることも、作られないこともありえます。公式の結論は、Job を冪等に書くことです。
- v1.32 以降、Job には `batch.kubernetes.io/cronjob-scheduled-timestamp` アノテーションが付き、元の予定時刻が RFC3339 で入ります。

最後のアノテーションは冪等性の鍵に使えそうです。Go のバッチなら、この予定時刻を「この回の ID」として処理済みかを DB で判定すれば、二重起動してもそこで止められます。ただし Job のアノテーションは Pod の環境変数には自動で渡りません。Job を API で読む（RBAC が要る）など別の工夫が必要で、この方法は試していません。

## 出典

- [CronJob | Kubernetes](https://kubernetes.io/docs/concepts/workloads/controllers/cron-jobs/)
- [CronJob API リファレンス | Kubernetes](https://kubernetes.io/docs/reference/kubernetes-api/workload-resources/cron-job-v1/)
