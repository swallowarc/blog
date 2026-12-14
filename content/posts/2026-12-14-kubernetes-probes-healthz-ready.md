---
title: "Kubernetes の 3 つのプローブの使い分けと、Go での /healthz と /ready の分け方"
date: 2026-12-14T12:02:42+09:00
slug: "2026-12-14-kubernetes-probes-healthz-ready"
categories: ["tips"]
tags: ["Kubernetes"]
---
Go のサービスの `/healthz` の中で、DB に `Ping` していないでしょうか。liveness にこれを使うと、DB が落ちた瞬間に全 Pod が一斉に再起動されます。起動が遅いサービスが、起動の途中で liveness に殺され続ける問題も、原因は同じ設計にあります。どちらも、プローブごとに「失敗したら何が起きるか」が違うことを踏まえて、載せる検査を選べば避けられます。公式ドキュメントを読み直して整理しました。

## 失敗したときに起きることが違う

[プローブの概念ページ](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/)の記述を図にすると、こうなります。

```mermaid
flowchart TD
    A["コンテナ起動"] --> B["startupProbe"]
    B -->|"成功"| C["liveness と readiness が動き出す"]
    B -->|"failureThreshold 回失敗"| D["kill して restartPolicy に従う"]
    C --> E["liveness 失敗: kill して再起動"]
    C --> F["readiness 失敗: EndpointSlice から外す。再起動はしない"]
```

startupProbe は起動時にだけ動き、定義してあれば、成功するまで liveness と readiness は実行されません。定義しない場合、liveness は readiness の成功を待たずに動き出します。readiness が通るまで liveness を待たせたければ、`initialDelaySeconds` か startupProbe が必要です。

## 起動が遅いなら startupProbe に猶予を持たせる

liveness の `periodSeconds` の既定値は 10、`failureThreshold` は 3 なので、起動後 30 秒ほど応答がないと殺されます。キャッシュの暖機やマイグレーションで 60 秒かかるサービスは、毎回その手前で殺され、起動のやり直しが続きます。

liveness 側の `failureThreshold` や `initialDelaySeconds` を大きくすると、起動後に本当にデッドロックしたときの検知まで遅くなります。[設定のチュートリアル](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)は、liveness と同じエンドポイントを見る startupProbe を足し、`failureThreshold × periodSeconds` を最悪の起動時間に合わせる方法を示しています。例では 30 × 10 = 300 秒が起動の猶予で、一度成功したら liveness が引き継ぎます。liveness は素早い検知のまま触らずに済みます。

```yaml
startupProbe:
  httpGet:
    path: /healthz
    port: 8080
  periodSeconds: 5
  failureThreshold: 30   # 最大 150 秒待つ
livenessProbe:
  httpGet:
    path: /healthz
    port: 8080
  periodSeconds: 10
  timeoutSeconds: 2
  failureThreshold: 3
readinessProbe:
  httpGet:
    path: /ready
    port: 8080
  periodSeconds: 5
  timeoutSeconds: 2
  failureThreshold: 2
```

数値は私が置いた出発点で、公式の推奨値ではありません。startup の猶予は、実際の起動時間を何回か測り、最悪値に余裕を足して決めます。

## DB が落ちたとき、どちらに入れると何が起きるか

公式は、liveness の実装を誤ると、高負荷時のコンテナ再起動、クライアントのリクエスト失敗、残った Pod への負荷集中という連鎖障害になりうると注意しています。公式が liveness の例に挙げているのはデッドロックのような、再起動で直る異常です。DB の疎通はそれにあたりません。同じ DB 障害を liveness と readiness のそれぞれに入れたときの違いは、次のとおりです。

```mermaid
flowchart TD
    X["DB が落ちる"] --> L["/healthz が DB を見ている"]
    X --> R["/ready が DB を見ている"]
    L --> L1["全 Pod が再起動"]
    L1 --> L2["再起動しても DB は直らず、また失敗"]
    L2 --> L1
    R --> R1["全 Pod が Service から外れる"]
    R1 --> R2["DB を使わないリクエストも全部失敗"]
```

liveness に入れると、直らない障害で再起動を繰り返します。readiness に入れると再起動は起きず、DB が戻れば自然に復帰しますが、全 Pod が同時に外れる点が残ります。

公式の readiness の節は、バックエンドへの強い依存があるアプリでは、liveness は自分が健全なら通し、readiness だけで依存先も確認する構成を勧めています。エラーしか返せない Pod にトラフィックを流さずに済むからです。

私の判断基準は一つで、「DB を使わずに返せるエンドポイントが、そのサービスにあるか」です。ほぼ全リクエストが DB を必要とするサービスなら、`/ready` で DB を見て構いません。DB なしで返せるエンドポイントが意味のある割合であるなら、`/ready` は初期化の完了だけにして、DB の状態はメトリクスとアラートで見るほうが、部分障害を全面障害にしないで済みます。後者は私の考えで、実際に試したものではありません。

もう一つ、公式が示す工夫があります。liveness と readiness で同じ軽いエンドポイントを使い、liveness の `failureThreshold` を大きくしておくと、kill される前にしばらく not-ready として観測される期間ができます。

## Go での実装

2 つのハンドラを分けるだけです。この回の環境には Go が無かったので、以下はコンパイルも実行もしていない、考え方を示すコードです。

```go
package main

import (
	"context"
	"database/sql"
	"net/http"
	"sync/atomic"
	"time"
)

func newHealthMux(db *sql.DB, initDone *atomic.Bool) *http.ServeMux {
	mux := http.NewServeMux()

	// liveness: プロセスが応答できるかだけ。外部には触れない
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})

	// readiness: 初期化が終わり、必要な依存先に届くか
	mux.HandleFunc("/ready", func(w http.ResponseWriter, r *http.Request) {
		if !initDone.Load() {
			http.Error(w, "initializing", http.StatusServiceUnavailable)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 500*time.Millisecond)
		defer cancel()
		if err := db.PingContext(ctx); err != nil {
			http.Error(w, "db unavailable", http.StatusServiceUnavailable)
			return
		}
		_, _ = w.Write([]byte("ok"))
	})
	return mux
}
```

`/ready` の内部タイムアウト（500ms）は、プローブの `timeoutSeconds`（既定 1 秒、上の例は 2 秒）より短くしておきます。依存先が詰まったときに、プローブのタイムアウトではなく、アプリ側で 503 を返せるようにするためです。

ハンドラの返す本文も短くします。kubelet は `httpGet` の本文を 10KiB で読み切って接続を閉じます。成否はステータスコード（200 以上 400 未満が成功）だけで決まりますが、アプリのログに connection reset by peer や broken pipe が出て、本物のネットワーク障害と見分けにくくなる、と公式が書いています。既存の大きなレスポンスのエンドポイントを流用せず、専用の軽いエンドポイントにします。

プローブの方式は、Go のサービスなら `httpGet`（または gRPC ヘルスチェック）で足ります。`exec` は実行のたびにプロセスを fork するので、Pod 密度が高く間隔が短いクラスタではノードの CPU を食う、と公式が注意しています。

最後に、私の推測を一つ。`/healthz` をアプリ本体と同じポートで提供すると、CPU 制限などで処理が詰まったときに liveness の応答も遅れて、高負荷時に再起動する形になりえます。`timeoutSeconds` に余裕を持たせるか、管理用に別ポートの listener を立てる手があります。

## 出典

- [Liveness, Readiness, and Startup Probes（Kubernetes ドキュメント）](https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/)
- [Configure Liveness, Readiness and Startup Probes（Kubernetes ドキュメント）](https://kubernetes.io/docs/tasks/configure-pod-container/configure-liveness-readiness-startup-probes/)
