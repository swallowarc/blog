---
title: "Kubernetes v1.38 の注目機能と、アップグレード前に見ておきたい swap の変更"
date: 2026-12-17T08:33:00+09:00
slug: "2026-12-17-kubernetes-v1-38-highlights"
categories: ["新機能"]
tags: ["Kubernetes"]
---
Kubernetes v1.38 が 12 月 16 日にリリースされました。[リリースブログ](https://kubernetes.io/blog/2026/12/16/kubernetes-v1-38-release/)が目玉として挙げている 4 件を読んだところ、アップグレード前に確認が要るのは、Pod-level resources を使った Pod の swap の扱いが変わる件だけでした。残りは試したくなったときに試せば足ります。順に見ていきます。

## Pod-level resources と in-place resize が Stable に

これまでは requests/limits をコンテナごとに書く必要がありました。Stable になった Pod-level resources では、`spec.resources` に Pod 全体の CPU・メモリ・hugepages の予算を書けます。ブログによると、Pod 内のコンテナ同士でその予算を共有できます。サイドカーが多くて、コンテナごとの値を決めにくい Pod に向いていると思います。

```yaml
spec:
  resources:
    requests:
      cpu: "2"
      memory: 4Gi
    limits:
      cpu: "2"
      memory: 4Gi
  containers:
    - name: app
      image: example/app
    - name: sidecar
      image: example/sidecar
```

この YAML は私が書いた最小の例で、v1.38 では動かしていません。

in-place resize も Stable で、Pod を作り直さずに Pod レベルの CPU・メモリの requests/limits を変えられます。どちらも Linux ノードでは既定で有効です。リサイズには `UpdatePodSandboxResources` を実装したコンテナランタイムが必要で、ブログは containerd と CRI-O が実装していると書いています。

## LimitedSwap のノードでは swap の扱いが変わる

こちらがアップグレード前の確認事項です。cgroup v2 で `swapBehavior: LimitedSwap` のノードでは、Pod-level resources を使う Pod の swap 上限が、Pod レベルのメモリ設定から計算されるようになります。リリースブログは次のように書いています。

> a Pod whose pod-level memory request equals its memory limit gets no swap at all, for the Pod or any of its containers, even if a container sets a memory request lower than its limit.

Pod レベルで memory の request と limit を同じ値にした Pod は、コンテナ側で request を limit より低くしていても、swap を一切使えません。上の YAML は両方 4Gi なので、これに当たります。swap に頼って動いている Pod が `spec.resources` を使っているなら、上げる前に洗い出したほうがいいです。[sneak peek](https://kubernetes.io/blog/2026/11/23/kubernetes-v1-38-sneak-peek/) にも同じ注意があり、公式のリリースノートも読むよう勧めています。

## Alpha の Dynamic Pods: 実行中の Pod にコンテナを足す

Pod は作ったあと、spec の大半を変えられません。ブログはこれを、AI エージェントのように短命なタスクのたびに新しいコンテナを起動したいワークロードで不便だと書いています。タスクごとに Pod を作って初期化するより、既存の Pod を使い回したいという話です。

v1.38 では `pods/dynamic` サブリソースを通じて、2 つの Alpha 機能が入りました。どちらも feature gate を有効にしないと使えません。

- `DynamicContainers`: 条件を満たす実行中の Linux Pod に、通常のコンテナを追加・削除できる
- `DynamicNodeLocalEphemeralVolumes`: 同じ仕組みを `emptyDir`、`configMap`、`secret` のようなノードローカルの一時ボリュームに広げる

どんな Pod が「条件を満たす」のかは、リリースブログには書かれていません。KEP の [#5972](https://www.kubernetes.dev/resources/keps/5972/) と [#6395](https://www.kubernetes.dev/resources/keps/6395/) にあるはずですが、私は読んでいません。Alpha なので、検証用のクラスターで挙動を見る段階だと思います。

## Beta の Workload-aware scheduling

分散学習のように、一定数の Pod が同時に配置されないと意味がないジョブがあります。同じネットワークトポロジーのドメインに置きたい、という要件もあります。Workload-aware scheduling は、こうした要件をスケジューリングとプリエンプションの判断に反映する仕組みです。gang scheduling とプリエンプションは v1.37 で Beta になっていて、v1.38 では次が Beta に加わりました。

- topology-aware scheduling: 同じトポロジードメインへの配置を要件に書ける
- Job との連携: Job の `spec.scheduling` に、スケジューリングの要件を直接書ける
- CompositePodGroup API と、ワークロードコントローラー向けに再利用できるスケジューリング API

最後の 2 つは、ブログに名前しか出ていなくて、何が変わるのかは私にはわかりません。いまのところ分散学習の Job に `spec.scheduling` を書いて試すのが、いちばん素直な入口だと思います。ただし opt-in のままで、有効化の手順はブログにないので、[KEP #4671](https://www.kubernetes.dev/resources/keps/4671/) などを見る必要があります。

Deployment 向けにも同じ `spec.scheduling` が Alpha で入っています。マルチ GPU のモデルサーバーのように全レプリカを一括で配置したいケース向けで、gang scheduling には `Recreate` 戦略が必要です。`RollingUpdate` との組み合わせは admission で拒否されます。

## 出典

- [Kubernetes v1.38: The Lotus of the Heart](https://kubernetes.io/blog/2026/12/16/kubernetes-v1-38-release/)
- [Kubernetes v1.38 Sneak Peek](https://kubernetes.io/blog/2026/11/23/kubernetes-v1-38-sneak-peek/)
- [v1.38.0 のリリースページ（GitHub）](https://github.com/kubernetes/kubernetes/releases/tag/v1.38.0)
- KEP: [#2837 Pod Level Resource Specifications](https://www.kubernetes.dev/resources/keps/2837/)、[#5419](https://www.kubernetes.dev/resources/keps/5419/)、[#5972](https://www.kubernetes.dev/resources/keps/5972/)、[#6395](https://www.kubernetes.dev/resources/keps/6395/)、[#4671](https://www.kubernetes.dev/resources/keps/4671/)
