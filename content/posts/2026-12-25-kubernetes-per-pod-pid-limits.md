---
title: "Kubernetes v1.38 の alpha 機能、Pod ごとに PID 数の上限を決める"
date: 2026-12-25T08:32:46+09:00
slug: "2026-12-25-kubernetes-per-pod-pid-limits"
categories: ["新機能"]
tags: ["Kubernetes"]
---
AI エージェントのサンドボックスや、ユーザーが投げたコードを動かす CI ランナーを Kubernetes に載せるなら、fork bomb でノードの PID を食い尽くされない備えが要ります。これまでの手段は kubelet の `podPidsLimit` だけで、ノードの全 Pod に同じ値がかかっていました。Kubernetes v1.38 で alpha になった Pod 単位の PID 上限は、この値を Pod ごとに下げられる機能です。[公式ブログ](https://kubernetes.io/blog/2026/12/23/kubernetes-v1-38-per-pod-pid-limits/)を読んだ内容を整理します。実クラスタでは動かしていないので、挙動はすべてブログの記述によるものです。

## ノード共通の上限だと困る場面

`podPidsLimit` は Kubernetes 1.14 からあります。困るのは、同じノードに性質の違う Pod が同居するときです。ログ収集やサービスメッシュのプロキシは PID を多めに使うので、上限を上げたくなります。上げると、信頼できないコードを動かす Pod の上限も一緒に緩みます。信頼できない側に合わせて下げれば、今度はインフラ系 Pod が足りなくなります。

## 書き方

feature gate `PerPodPIDLimit` を有効にすると、Pod の `spec.resources.limits.pids` に値を書けます。ブログの例です。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: agent-sandbox
spec:
  resources:
    limits:
      pids: "512"
  containers:
  - name: agent
    image: sandbox-agent:latest
```

書く場所はコンテナではなく Pod の `spec.resources` です。コンテナ単位の `limits.pids` と `requests.pids` は拒否されます。Pod 内のコンテナは同じ PID の枠を共有します。

実効値は、Pod の指定値とノードの `podPidsLimit` の低いほうです。ノードが 4096 の場合、ブログの例では次のようになります。

| Pod の `limits.pids` | 実効値 | 備考 |
|---|---|---|
| 未指定 | 4096 | 従来どおり |
| 512 | 512 | |
| 8192 | 4096 | Pod に `PIDLimitCapped` の Warning イベント |

ノードの `podPidsLimit` が `-1`(上限なし)なら、Pod の値がそのまま使われます。インフラ系 Pod は何も書かなければ 4096 のまま、サンドボックスだけ 512 にできます。

指定できる値は 128 以上 16384 以下の整数です。下限は、exec probe や PreStop hook を持つ複数コンテナの Pod で測った PID 使用量から、上限はマネージド環境で観測された値から決めたとされています。16384 を超えて必要なら、ノードの `podPidsLimit` で賄うことになります。

`limits.pids` は QoS クラスを変えず、スケジューラの bin-packing にも使われません。稼働中の Pod に対する in-place resize でも変更できません。

## 効いているか確かめる

ブログの方法は 2 つです。1 つ目は、ノード上で Pod の cgroup の `pids.max` を読むことです。まず Pod の UID とノード名を取ります。

```sh
kubectl get pod agent-sandbox -o jsonpath='{.metadata.uid}{"\n"}{.spec.nodeName}{"\n"}'
```

そのノードで、UID を含む名前の cgroup ディレクトリを探し、中の `pids.max` を読みます。ブログは `find /sys/fs/cgroup` に `-name "*pod${POD_UID}*"` を渡して `cat {}/pids.max` する形を示していて、`limits.pids: 512` なら `512` が出るはずです。上限に達した Pod 内では `fork: retry: Resource temporarily unavailable` になります。

2 つ目は、切り詰めがあったかをイベントで見ることです。

```sh
kubectl get events --field-selector involvedObject.name=agent-sandbox,reason=PIDLimitCapped
```

後で触れるとおり、alpha では Pod の status に実効値が出ません。実効値を知る手段はこの 2 つです。

## alpha の制約

有効化には、kube-apiserver と kubelet の両方で gate を有効にすることと、Linux の cgroup v2 のノードであることが必要です。cgroup v1 のノードでは、`limits.pids` 付きの Pod は kubelet の admission で拒否されます。Windows ノードでは、gate に関係なく拒否されます。

そのほかの制約は次のとおりです。

- LimitRange が使えません。namespace ごとの既定値や最大値は決められないので、ブログは当面 admission webhook か ValidatingAdmissionPolicy で補うよう書いています。
- `status.resources` にノードで切り詰められた後の値が出ません。
- kubelet が `cgroupsPerQOS: false` だと、Pod の cgroup が作られないので上限は効きません。Pod は受理され、エラーも出ません。サンドボックス用ノードの kubelet 設定は、有効化の前に見ておきたいところです。
- gate を無効にして kubelet を再起動すると、実行中の Pod が再 admission され、`limits.pids` を持つ Pod は Failed になります。持たない Pod は影響を受けません。

混在クラスタでは、スケジューラの判断に抜けがあります。

```mermaid
flowchart TD
  A["limits.pids 付きの Pod"] --> B["スケジューラ: gate を宣言しているノードか"]
  B -->|"はい"| C["kubelet: cgroup v2 か"]
  B -->|"いいえ"| D["そのノードには置かない"]
  C -->|"はい"| E["起動"]
  C -->|"いいえ"| F["admission で拒否"]
```

kubelet は gate を `node.status.declaredFeatures` に載せ、スケジューラはそれを見て対応ノードにだけ Pod を置きます。ただし cgroup のバージョンは見ないので、gate を有効にした cgroup v1 のノードに置かれて、そこで拒否されることがあります。

beta は v1.39 が目標です。gate の既定有効化、LimitRange 対応、`status.resources` への実効値の報告、cgroup v2 を Node Declared Features の要件にするかの検討が挙がっています。

私は、今の段階でサンドボックス基盤の本番に入れるのは見送り、まず検証クラスタで `pids.max` とイベントがブログどおり出るかを見ると思います。gate を戻すと Pod が落ちる点と、LimitRange で強制できない点が、運用に響くからです。

## 出典

- [Kubernetes v1.38: Per-Pod PID Limits in Alpha](https://kubernetes.io/blog/2026/12/23/kubernetes-v1-38-per-pod-pid-limits/)
