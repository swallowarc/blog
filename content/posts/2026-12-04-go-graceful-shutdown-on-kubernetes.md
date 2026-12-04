---
title: "Go アプリを Kubernetes で更新するときに、preStop・SIGTERM・Shutdown をどの順で動かすか"
date: 2026-12-04T12:06:58+09:00
slug: "2026-12-04-go-graceful-shutdown-on-kubernetes"
categories: ["tips"]
tags: ["Kubernetes", "Go"]
---
SIGTERM を受けたらすぐ `http.Server.Shutdown` を呼ぶ。Go のグレースフルシャットダウンでよく見るこの書き方を、そのまま Kubernetes に載せると、ローリング更新のたびに接続拒否が少し出ることがあります。小さな Go サーバーと疑似ロードバランサーを作って、再現してみました。なお実クラスタでは動かしていません。以下の実験は手元のマシン（Go 1.24.4）の中で完結していて、Kubernetes 側の挙動は公式文書の記述に沿って書いています。

## まず再現してみた

サーバーは、SIGTERM を受けたら readiness を false にして、`delay` だけ待ってから `Shutdown` を呼びます。クライアントは、SIGTERM の 2 秒後まで同じ宛先に 50ms ごとにリクエストを送り続けます。「Pod が終了処理に入っても、経路側がそれに気づくまで少し遅れる」状況を、2 秒の遅れで置き換えたものです。

```go
var ready atomic.Bool
ready.Store(true) // /readyz がこの値を返す

ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
defer stop()

done := make(chan struct{})
go func() {
	defer close(done)
	<-ctx.Done()
	stop() // 2 回目のシグナルは既定の動作（終了）に戻す
	ready.Store(false)
	time.Sleep(delay) // ここを 0 秒にするか 3 秒にするかだけ変える
	sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	srv.Shutdown(sctx)
}()

if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
	log.Fatal(err)
}
<-done // Shutdown が終わる前に main を抜けない
```

```
DELAY=0s  lag=2s  ok=20 fail=40
DELAY=3s  lag=2s  ok=60 fail=0
```

待ちなしだと、リスナーが閉じた瞬間から 2 秒間のリクエストがすべて接続拒否でした。3 秒待つと 0 件です。処理中だった 300ms のリクエストは、どちらも `Shutdown` が待ってくれたので落ちていません。`Shutdown` は処理中のリクエストを守ってくれますが、これから届くリクエストは守ってくれない、ということです。

## なぜ隙間ができるのか

[Pod の終了フロー](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/)には、kubelet がグレースフルシャットダウンを始めるのと「同じタイミングで」、コントロールプレーンが終了中の Pod を EndpointSlice から外すかどうかを評価する、と書かれています。二つの間に順序の保証はありません。

```mermaid
sequenceDiagram
    participant K as kubelet
    participant A as Go アプリ
    participant C as コントロールプレーン
    K->>A: preStop（sleep）
    C->>C: エンドポイントを終了中にして経路側へ伝える
    Note over A,C: この間もリクエストは届く
    K->>A: preStop が終わったら SIGTERM
    A->>A: Shutdown で処理中を待つ
    K->>A: 猶予が切れたら SIGKILL
```

[フックの文書](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)によると、`preStop` は TERM の送信より前に終わる必要があり、猶予時間のカウントダウンは `preStop` の実行前から始まっています。だから `preStop` で数秒寝れば、その間に経路側の変更が行き渡るのを待てます。上の実験で `delay` を 3 秒にしたのは、これを模したものです。

## sleep の書き方は exec と組み込みの 2 つ

```yaml
lifecycle:
  preStop:
    exec:
      command: ["sleep", "10"]
```

```yaml
lifecycle:
  preStop:
    sleep:
      seconds: 10
```

前者はコンテナの中で `sleep` コマンドを実行するので、distroless や scratch のように `sleep` が入っていないイメージでは動きません。フックが失敗するとコンテナが kill される（フックの文書）ので、更新のたびに再起動がかかります。

後者は、フックの文書によると kubelet 自身が実行するので、コンテナ側に何も要りません。Go の静的バイナリだけのイメージでも使えます。[フィーチャーゲートの一覧](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/)では、`PodLifecycleSleepAction` は 1.29 で alpha、1.30 から beta で既定有効、1.34 で stable です。1.30 以降のクラスタなら何もせず使えて、1.29 以前だと exec の sleep しかありません。

## 猶予時間は preStop と Shutdown の合計で決める

`terminationGracePeriodSeconds` は、`preStop` の時間とアプリが止まるまでの時間の合計をまかなう必要があります。決める順番は、先に `preStop` の秒数、次に `Shutdown` のタイムアウト、最後に猶予です。

- `preStop` の sleep: 10 秒
- `Shutdown` のタイムアウト: 25 秒（いちばん遅いリクエストが終わるまで）
- 猶予: 10 + 25 に余裕を足して 40 秒

既定の猶予は 30 秒です。猶予を触らずに `preStop` を 10 秒入れると、`Shutdown` に使えるのは 20 秒を切ります。そこへ 25 秒のタイムアウトを組むと、`Shutdown` が待っている最中に SIGKILL で切られます。`Shutdown` のタイムアウトは、必ず「猶予 − preStop」より短くしてください。

## readiness をアプリ側で切り替える意味

終了中の Pod は Kubernetes が not ready 扱いにするなら、アプリ側で readiness を false にする意味があるのか。調べる前はそれが疑問でした。

文書の答えは、終了中のエンドポイントは `ready` が常に `false` で、実際の状態は `serving` で見える、というものです（[終了フローのチュートリアル](https://kubernetes.io/docs/tutorials/services/pods-and-endpoint-termination-flow/)に出力例があります）。Service 経由で受けるだけなら、アプリ側の切り替えがなくても、エンドポイントは終了中として扱われます。アプリが readiness を false にしても、経路側への伝わりが早くなるわけではないので、待ち時間の代わりにはなりません。上の実験の疑似ロードバランサーは `/readyz` を見ていないので、この実験で readiness の効果は測っていません。

それでも私は、`Shutdown` の直前に 1 行入れておくつもりです。Pod を直接ヘルスチェックするロードバランサーの場合、その挙動は Kubernetes の文書の範囲外で、そこでは役に立つかもしれないからです。

## つまずきやすいところ

- `signal.NotifyContext` を使うと、SIGTERM で即終了する既定の動作が上書きされます。[公式](https://pkg.go.dev/os/signal#NotifyContext)によると、`stop` を呼ぶまでは、続けてシグナルを受けても終了しません。上のコードで `stop()` を早めに呼んでいるのはそのためです。
- `Shutdown` を呼ぶと `ListenAndServe` は `ErrServerClosed` ですぐ戻ります。[`net/http` の文書](https://pkg.go.dev/net/http#Server.Shutdown)にあるとおり正常終了なので、エラー扱いにしないでください。ただ、そのまま `main` を抜けると `Shutdown` の待ちが中断されます。上のコードで `done` を待つのはこのためです。
- `Shutdown` は WebSocket のようなハイジャックされた接続を待ちません。長い接続があるなら、`RegisterOnShutdown` で別に通知します。
- 終了フローの文書によると、TERM が送られるのはコンテナのプロセス 1 です。起動をシェルのラッパー経由にしていると、Go のプロセスにシグナルが届かないことがあります。

## 出典

- [Termination of Pods（Kubernetes 公式）](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/)
- [Container Lifecycle Hooks（Kubernetes 公式）](https://kubernetes.io/docs/concepts/containers/container-lifecycle-hooks/)
- [Explore Termination Behavior for Pods And Their Endpoints（Kubernetes 公式）](https://kubernetes.io/docs/tutorials/services/pods-and-endpoint-termination-flow/)
- [Feature Gates（Kubernetes 公式）](https://kubernetes.io/docs/reference/command-line-tools-reference/feature-gates/)
- [os/signal.NotifyContext（Go 公式）](https://pkg.go.dev/os/signal#NotifyContext)
- [net/http Server.Shutdown（Go 公式）](https://pkg.go.dev/net/http#Server.Shutdown)
