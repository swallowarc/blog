---
title: "Deployment のレプリカをゾーンとノードに散らす topologySpreadConstraints の書き方と落とし穴"
date: 2026-12-18T12:02:34+09:00
slug: "2026-12-18-topology-spread-constraints-deployment"
categories: ["tips"]
tags: ["Kubernetes", "topologySpreadConstraints"]
---
何も書かずに Deployment を作ると、レプリカがどう散るかはスケジューラ任せです。[公式ドキュメント](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/)によると、制約を書かない Pod にはデフォルトの制約が効きます。ただ、どちらも `ScheduleAnyway` で、ノード（hostname）は `maxSkew: 3`、ゾーンは `maxSkew: 5` です。スコアに加点されるだけで、偏っても Pod は置かれます。ゾーン障害やノード障害に耐えたいなら、自分で書く必要があります。

## まず書く形

私ならゾーンは必ず散らし、ノードは「できれば」にします。ノードまで `DoNotSchedule` にすると、後述のとおり Pending になりやすいからです。

```yaml
spec:
  template:
    metadata:
      labels:
        app: api
    spec:
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: topology.kubernetes.io/zone
          whenUnsatisfiable: DoNotSchedule
          labelSelector:
            matchLabels:
              app: api
          matchLabelKeys:
            - pod-template-hash
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: ScheduleAnyway
          labelSelector:
            matchLabels:
              app: api
          matchLabelKeys:
            - pod-template-hash
```

## maxSkew は「全体の最小値との差」

`maxSkew` は、置き先のドメインの Pod 数と、全ドメインで最小の Pod 数との差の上限です。平均との差ではありません。公式の例は、3 つのゾーンに Pod が 2・2・1 個いて `maxSkew: 1` の場合です。

```mermaid
flowchart LR
    A["ゾーン A: 2 個"] --> R1["置くと 3 個。3 - 1 = 2 で超過"]
    B["ゾーン B: 2 個"] --> R2["置くと 3 個。3 - 1 = 2 で超過"]
    C["ゾーン C: 1 個 (最小)"] --> R3["置くと 2 個。2 - 1 = 1 で OK"]
```

`DoNotSchedule` なら置けるのは C だけです。`ScheduleAnyway` なら A や B にも置かれますが、偏りを減らす C のほうが高く評価されます。公式によると、この評価はリソース使用率などの他の優先度と合算されます。

## 制約を 2 つ重ねると Pending になる

複数の制約は論理 AND で、すべてを満たすノードしか候補になりません。公式の衝突例は、ゾーン A にノード 2 台（node1 に 2 個、node2 に 1 個）、ゾーン B にノード 1 台（node3 に 2 個）の構成で、両方とも `DoNotSchedule`、`maxSkew: 1` です。

```mermaid
flowchart TD
    Z["ゾーン制約: A は 3 個、B は 2 個 → 置けるのは B"] --> X["B にあるのは node3 だけ。node3 は node 制約で不可"]
    N["ノード制約: 最小は node2 の 1 個 → 置けるのは node2"] --> X
    X --> P["Pod は Pending"]
```

回避策として公式が挙げるのは、`maxSkew` を上げるか、片方を `ScheduleAnyway` にすることです。私は後者を選びます。`maxSkew` を上げると、ゾーンで守りたい均等さまで緩むからです。同じ `topologyKey` と `whenUnsatisfiable` の組は 1 つしか書けませんが、`topologyKey` が違う制約ならそれぞれ別の `whenUnsatisfiable` を付けられます。上の manifest はこの形です。

## ローリングアップデートでは matchLabelKeys を付ける

ローリングアップデート中は、旧 ReplicaSet と新 ReplicaSet の Pod が同じ `app: api` を持って同居します。`labelSelector` が `app` だけだと、新旧が混ざって数えられます。そこで `matchLabelKeys` に `pod-template-hash` を指定します。Deployment コントローラが自動で付けるラベルなので、リビジョンごとに別々に偏りを計算できます。

- `matchLabelKeys` は 1.27 でベータになり、既定で有効です。`labelSelector` が無いと指定できず、同じキーを `labelSelector` にも書くのは禁止です。
- 1.34 から、`matchLabelKeys` に対応するラベルが `labelSelector` に明示的にマージされるようになりました。それ以前は暗黙の処理でした。旧挙動に戻すには、kube-apiserver の `MatchLabelKeysInPodTopologySpreadSelectorMerge` を無効にします。公式はこの 2 つで結果がどう変わるかまでは書いていません。
- Pod のラベルを、Deployment ではなく Pod 自体で直接書き換えても、マージ済みの `labelSelector` には反映されません。公式は、直接書き換えうるラベルとの併用を勧めていません。

## 設定したのに効かないとき

- ghost pod: Pod 自身のラベルが `labelSelector` に一致しないと、その Pod は自分を数えません。置いても偏りの計算が変わらないので、同じドメインに積み上がります。公式はこれを ghost pod と呼んでいます。テンプレートのラベルと `labelSelector` は揃えます。
- ノードのラベル欠落や打ち間違い: スケジューラは、制約に書いた `topologyKey` をすべて持つノードしか見ません。公式の例では、`zone` を `zone-typo` と打ち間違えたノードには Pod が置かれず、そこにいる Pod も偏りの計算から外れます。新しいノードグループを足したときは、ラベルを確認します。
- スケールダウン: Pod が減るときに制約が保たれる保証は無く、偏る可能性があります。公式は [Descheduler](https://github.com/kubernetes-sigs/descheduler) での再配置を挙げています。
- ノード 0 台のノードプール: スケジューラは、ゾーンの一覧を既存のノードから判断します。0 台までスケールインしたゾーンは、ノードが 1 台できるまで存在しないものとして扱われます。公式は、制約とドメインの全体像を理解しているノードオートスケーラーで回避するよう書いています。

この最後の問題には `minDomains` が使えそうです。公式によると、対象ドメインの数が `minDomains` 未満のとき、全体最小値は 0 として扱われます。たとえば `minDomains: 3`、`maxSkew: 1` でゾーンが 2 つしか見えなければ、各ゾーンに 1 個置いた後の Pod は Pending になり、ノード追加のきっかけになるはずです。これは仕様から私が読み解いた使い方で、オートスケーラーと組み合わせた実機では確かめていません。本番に入れる前に試してください。`minDomains` は `DoNotSchedule` のときしか指定できません。

## 出典

- [Pod Topology Spread Constraints（Kubernetes 公式ドキュメント）](https://kubernetes.io/docs/concepts/scheduling-eviction/topology-spread-constraints/)
- [同ドキュメントの Markdown 原文（kubernetes/website）](https://raw.githubusercontent.com/kubernetes/website/main/content/en/docs/concepts/scheduling-eviction/topology-spread-constraints.md)
- [Descheduler](https://github.com/kubernetes-sigs/descheduler)
