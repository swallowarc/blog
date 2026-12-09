---
title: "Kubernetes の CPU limit を外すと、Go の GOMAXPROCS はどうなるか"
date: 2026-12-09T12:05:36+09:00
slug: "2026-12-09-k8s-cpu-limit-and-go-gomaxprocs"
categories: ["tips"]
tags: ["Kubernetes", "Go"]
---
Go 1.25 から、コンテナ内の Go は CPU limit を見て GOMAXPROCS を決めるようになりました。そのため「limit を外すか」は、Go から見ると「自動設定を手放すか」という話にもなります。公式ブログと各ドキュメントを読み、cgroup の CPU 制限をかけた状態で小さなプログラムを動かして確かめました。

結論を先に書くと、limit を付けた Pod で Go 1.25 以上なら、何もしなくても GOMAXPROCS が limit に揃い、スロットリングはかなり減ります。limit を外すなら、GOMAXPROCS は自分で決めることになります。決めなければノードのコア数が使われるからです。

## limit と GOMAXPROCS は別の種類の制限

[Go 公式ブログ](https://go.dev/blog/container-aware-gomaxprocs)によると、GOMAXPROCS は並列度の上限で、同時に動く goroutine の数を決めます。CPU limit は cgroup の帯域制限で、一定の時間に使える CPU 時間の合計を決めます。周期は通常 100ms なので、「8 CPU の limit」は 100ms ごとに 800ms 分の CPU 時間が使える、という意味です。[Kubernetes のドキュメント](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)でも、limit はカーネルがスロットリングで強制し、requests は競合時の重みとして使われると説明されています。

Go 1.24 以前は GOMAXPROCS がノードのコア数になります。limit が 3 CPU でノードが 16 コアだと、こうなります。

```mermaid
sequenceDiagram
  participant G as Go (16 スレッド)
  participant K as カーネル (cgroup)
  Note over G,K: 100ms の周期の始まり
  G->>K: 16 スレッドで一斉に走る
  Note over K: 予算 300ms を序盤で使い切る
  K-->>G: 周期の終わりまで全スレッド停止
  Note over G,K: 次の周期で再開
```

ブログは、この停止が「ぶつ切り」で、GOMAXPROCS を下げたときのやわらかい待ちより tail latency に響くと書いています。並列度の低い処理でも、GC のような runtime 自身の仕事が CPU のスパイクを作り、スロットリングを起こしうるそうです。

## Go 1.25 での自動設定

一次資料は [runtime パッケージのドキュメント](https://pkg.go.dev/runtime#GOMAXPROCS)と [GODEBUG のページ](https://go.dev/doc/godebug)です。

- 既定値は、論理 CPU 数、CPU affinity、cgroup の quota / period のうち最小のものです。
- quota が小数なら切り上げます。論理 CPU 数が 2 以上なら 2 未満にはなりません。この下限はブログには出てきません。
- 見るのは limit で、requests は見ません。
- 環境変数 `GOMAXPROCS` の設定や `runtime.GOMAXPROCS(n)` の呼び出しで、自動設定と定期更新は止まります。`runtime.SetDefaultGOMAXPROCS()` で戻せます。
- limit が実行中に変わっても、最大で 1 秒に 1 回の頻度で追従します。
- `GODEBUG=containermaxprocs=0` で cgroup を見なくなり、`updatemaxprocs=0` で定期更新が止まります。
- `go.mod` の `go` 行が 1.24 以下だと、この 2 つが既定で 0 になります。コンパイラだけ 1.25 にしても効かないので、`go` 行は確認したほうがいいです。

## 手元で確かめた

systemd の scope に CPUQuota をかけ（cgroup v2 の `cpu.max` が書き換わります）、16 コアのマシンで Go 1.25.5 のプログラムを動かしました。Kubernetes の外ですが、Go が読むのは同じ `cpu.max` です。起動時の GOMAXPROCS は次のとおりでした。

```sh
systemd-run --user --scope -q -p CPUQuota=250% ./t info
```

| 条件 | GOMAXPROCS |
| --- | --- |
| quota 300% | 3 |
| quota 250% | 3（切り上げ） |
| quota 50% | 2（下限） |
| quota 300% かつ `GODEBUG=containermaxprocs=0` | 16 |
| quota 300% かつ `GOMAXPROCS=5` | 5 |

次に、スロットリングで実際に遅くなるかを見ました。10ms ごとに約 28ms 分の CPU 仕事を起動し（平均でほぼ 3 CPU。limit ぎりぎりの厳しい設定です）、各仕事が終わるまでの時間を測っています。仕事は小さなメモリ確保を含み、GC も動きます。quota 300% の中で 8 秒間、設定ごとに 3 回ずつ動かしました。

```sh
systemd-run --user --scope -q -p CPUQuota=300% env GOMAXPROCS=16 ./t
```

| GOMAXPROCS | 完了までの時間 p50 | p99 | スロットリングされた周期 |
| --- | --- | --- | --- |
| 3 | 23〜24ms | 38〜79ms | 0〜1 / 約 83 |
| 16 | 107〜124ms | 372〜490ms | 75〜81 / 約 83 |

GOMAXPROCS=16 では、ほぼ全ての周期で止められ、p99 は 5〜10 倍になりました。しかも、仕事を起動するループ自身も止められ、8 秒間に起動できた仕事が 800 件から 490〜533 件に減っています。実際に処理した量が少ないのに遅いので、差は表の数字より大きいはずです。limit なしで GOMAXPROCS=16 のときの p99 は 61ms でした（1 回のみ）。

ブログは、スパイクの多い負荷では、GOMAXPROCS が limit に揃うと短時間の並列実行ができなくなり、かえって遅くなりうると注意しています。100ms ごとに 16 個の仕事（各 12ms 分）を一斉に起動して試しましたが、GOMAXPROCS=3 のほうが速く（p99 86ms 対 798ms）、再現しませんでした。仕事ごとにメモリを確保していたので、16 並列では GC の消費が大きく、平均が limit を超えていたのだと思います。確保のない純計算では試していません。

## 自分の Pod で確かめる

スロットリングは、cAdvisor の 2 つのカウンタの比で見ます。

```
rate(container_cpu_cfs_throttled_periods_total[5m])
  / rate(container_cpu_cfs_periods_total[5m])
```

平均の CPU 使用率が limit より十分低いのに、この比が高ければ怪しいです。Go 1.25 未満で GOMAXPROCS がノードのコア数になっているときに出やすい形です。Pod 内の値は、起動時にログへ出せます。

```go
slog.Info("runtime", "gomaxprocs", runtime.GOMAXPROCS(0), "numcpu", runtime.NumCPU())
```

limit が付いているのに 2 つの値が同じなら、`go.mod` の `go` 行が 1.24 以下か、`GOMAXPROCS` が Deployment の env に残っているかを疑います。

## limit を外すとき

limit を外した Go が requests から GOMAXPROCS を決められないのは、requests が上限ではないからです。ブログは、requests から決めると空いている CPU を使えなくなる、と説明しています。外す構成は、空き CPU を使える代わりに、並列度の過大さを自分で抱える構成です。ブログによれば、最悪になるのは、128 コアのノードで 2 CPU だけ割り当てられた小さなコンテナのように、GOMAXPROCS が実効的な上限をはるかに超える場合で、そこでは limit を付けるか GOMAXPROCS を明示することを考える価値があるそうです。

私の考えでは、レイテンシを守りたい API サービスは limit を付けて自動設定に任せるのが楽です。limit には余裕を持たせて、上のスロットリング比率を監視します。遅れてよいバッチやワーカーで limit を外すなら、requests に近い値を `GOMAXPROCS` で明示するのがよさそうです。ノードの大きさで挙動が変わらなくなります。ただし env で固定すると limit の変更には追従しないので、値が二か所に増えます。Downward API で `requests.cpu` を env に渡せば同期できそうですが、試していません。

## 出典

- [Container-aware GOMAXPROCS（Go Blog）](https://go.dev/blog/container-aware-gomaxprocs)
- [runtime パッケージ GOMAXPROCS（pkg.go.dev）](https://pkg.go.dev/runtime#GOMAXPROCS)
- [Go, Backwards Compatibility, and GODEBUG](https://go.dev/doc/godebug)
- [Resource Management for Pods and Containers（Kubernetes）](https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/)
