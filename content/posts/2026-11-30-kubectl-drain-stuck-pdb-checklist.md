---
title: "PDB を設定しているのに kubectl drain が止まるとき、確認する順番"
date: 2026-11-30T12:02:10+09:00
slug: "2026-11-30-kubectl-drain-stuck-pdb-checklist"
categories: ["tips"]
tags: ["Kubernetes", "PodDisruptionBudget"]
---
ノードのメンテナンスで `kubectl drain` を打つと、次の行が延々と繰り返されて進まないことがあります。

```
error when evicting pods/"api-xxxxx" -n "prod" (will retry after 5s): Cannot evict pod as it would violate the pod's disruption budget.
```

この表示は PDB が仕事をしているだけなので、それ自体は異常ではありません。困るのは、PDB を入れたときの想定ではもう通るはずなのに通らない場合です。止まったときに何をどの順で見るかを、公式ドキュメントと運用者の記事から整理しました。ただし、ここに書く流れをクラスターで再現して確かめてはいません。

## まず、待っているだけか詰まっているかを見分ける

`kubectl drain` は Pod を削除しているのではなく、Eviction API に退避を頼んでいます。[API-initiated Eviction のページ](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/)によると、返事は 3 通りです。

- 200: 退避してよい
- 429: 今は PDB の都合で退避できない。あとでもう一度頼めば通るかもしれない
- 500: 設定ミスで退避できない。例として、同じ Pod に複数の PDB が当たっている場合

429 は時間が解決することがあります。drain は 5 秒ごとに再試行します。[CKA 向けの解説記事](https://cloudopsblog.com/blog/cka/pdbs)には、`minAvailable: 2` の 3 レプリカから 2 つを同じノードで退避する例があります。1 つ目は通り、2 つ目は 429 で数回待たされ、代わりの Pod が Ready になった時点で通っています。著者は、数行の再試行は普通で、終わらないものだけが問題だと書いています。

一方 500 は設定を直さない限り変わりません。著者によれば、drain は 500 を再試行せずにそこで止まります。

最初に見るのはログの行数ではなく、PDB の `ALLOWED DISRUPTIONS` です。

```sh
kubectl get pdb -A
```

0 のままで、その PDB が退避したい Pod を守っているなら、待っても進みません。

```mermaid
flowchart TD
    A["drain が再試行を繰り返す"] --> B["kubectl get pdb -A"]
    B --> C{"ALLOWED が 0 のまま?"}
    C -->|"いいえ"| D["少し待つ。代わりの Pod が Ready になれば進む"]
    C -->|"はい"| E{"代わりの Pod は Ready?"}
    E -->|"Pending"| F["スケジュールできない原因を見る"]
    E -->|"Ready にならない"| G["readiness と unhealthyPodEvictionPolicy を見る"]
    E -->|"Ready だが 0"| H["replicas と PDB の数字を見る"]
    A --> I{"エラーが 500 系?"}
    I -->|"はい"| J["同じ Pod に複数の PDB が当たっていないか"]
```

## ALLOWED が 0 になる原因

### 数字そのものが 0 を作っている

公式の [PDB 設定ページ](https://kubernetes.io/docs/tasks/run-application/configure-pdb/)は、`maxUnavailable: 0`、または `minAvailable` がレプリカ数と同じ場合は、自発的な退避を 1 つも許さないと書いています。その Pod がいるノードの drain は完了しませんが、PDB の意味としてはそれが正しい動作だと説明されています。

レプリカ 1 で `minAvailable: 1` という組み合わせは、運用者の事例でもよく出てきます（[EKS での例](https://devopsboys.com/today-i-fixed/aws-eks-node-drain-pdb-blocking-fix)）。HPA の `minReplicas` が 1 なら、負荷の低い時間帯にだけ同じ状態になります。

割合指定は切り上げで計算されます。7 Pod で `minAvailable: "50%"` なら 4 Pod が必要です。`maxUnavailable` を割合で書いた場合も、退避できる数が切り上がります。同じ公式ページは、レプリカが 1 つだけなら、その 1 つが退避対象になるので、実質 100% が止まりうると書いています。割合で書くと、小さいデプロイでは PDB が何も守らなくなる場合があるということです。

### 代わりの Pod が Ready にならない

退避された Pod の代わりが Ready になるまで、予算は戻りません。公式の [Disruptions のページ](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)には、3 ノードで空きがなく、代わりの Pod が Pending のまま drain が止まる例があります。ノードを足さないと進みません。

```sh
kubectl get pods -n prod -l app=api -o wide
kubectl describe pod <Pending の Pod>
```

`Insufficient cpu` のようなスケジューラのメッセージが出ていれば、PDB ではなく容量の問題です。

### もともと Ready でない Pod がいる

PDB は Ready の Pod を数えます。CrashLoopBackOff や readiness 失敗の Pod が 1 つあるだけで、予算は 1 つ減った状態から始まります。

公式によると、既定の `IfHealthyBudget` ではこの種の Pod が drain を止めることがあり、`unhealthyPodEvictionPolicy: AlwaysAllow` を PDB に設定することが推奨されています。Ready でない Pod は予算に関係なく退避できるようになります。

```yaml
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: api
spec:
  maxUnavailable: 1
  unhealthyPodEvictionPolicy: AlwaysAllow
  selector:
    matchLabels:
      app: api
```

Go のサービスで readiness のエンドポイントが DB などの外部依存まで見ていると、依存先が一瞬不調になっただけで全レプリカが NotReady になります。PDB は Ready の数で数えるので、そのタイミングでメンテナンスが重なれば予算は 0 です。readiness に何を含めるかは、PDB との相性も含めて決めたほうがよさそうです。

### 同じ Pod に PDB が 2 つ当たっている

上の 500 の原因です。Eviction API は、複数の PDB が当たっている Pod の退避を許しません。公式は、重なる PDB は避けるほうがよく、重なりを許す場面は PDB の付け替え中くらいだとしています。

空の selector（`{}`）は、その namespace の全 Pod に当たります。共通の PDB を入れたあとに個別の PDB を足すと、重なる可能性があります。

## 突破したくなったとき

- `--disable-eviction`: 退避ではなく単なる DELETE を送るので、すべての PDB を無視します。cloudopsblog は、出力が `evicted` ではなく `deleted` になるので見分けられると書いています。
- `--force`: 名前から PDB を越えるように見えますが、cloudopsblog によると、これはコントローラーのない Pod も対象にするだけで、PDB は越えません。
- 詰まっている Pod を `kubectl delete pod` で消す: 動きますが、PDB が防ぎたかった停止を自分で起こします。

Eviction API のページは、どうしても止まったままのときの手として「少し待ってから Pod を直接削除する」を挙げています。ただしその前に、自動処理を止めて、詰まっているアプリを調べるよう勧めています。

## 自動化で drain を呼ぶなら

`--timeout` を付けると、既定の無期限待ちが、非 0 終了のエラーになります。

```sh
kubectl drain <node> --ignore-daemonsets --timeout=5m
```

タイムアウトしてもノードは cordon されたままなので、`kubectl uncordon` が要ります。cloudopsblog によれば、kubeadm のアップグレードもクラウドのノードプール更新も、クラスターオートスケーラーの縮小も、同じ退避の仕組みを通ります。厳しすぎる PDB が 1 つあると、drain だけでなくそれらも止まります。

## 出典

- [Specifying a Disruption Budget for your Application | Kubernetes](https://kubernetes.io/docs/tasks/run-application/configure-pdb/)
- [Disruptions | Kubernetes](https://kubernetes.io/docs/concepts/workloads/pods/disruptions/)
- [Safely Drain a Node | Kubernetes](https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/)
- [API-initiated Eviction | Kubernetes](https://kubernetes.io/docs/concepts/scheduling-eviction/api-eviction/)
- [Fix kubectl drain Blocked by Pod Disruption Budgets（cloudopsblog）](https://cloudopsblog.com/blog/cka/pdbs)
- [kubectl drain stuck（EKS での事例、DevOpsBoys）](https://devopsboys.com/today-i-fixed/aws-eks-node-drain-pdb-blocking-fix)
