---
title: "Kubernetes v1.38 の seccomp プロファイルを OCI レジストリから取得する機能（alpha）"
date: 2026-12-24T08:31:54+09:00
slug: "2026-12-24-k8s-seccomp-profile-from-oci-registry"
categories: ["新機能"]
tags: ["Kubernetes", "seccomp", "CRI-O"]
---
seccomp のプロファイルを Pod に適用するとき、`type: Localhost` だと JSON ファイルを全ノードに置いておく必要があります。Kubernetes v1.38 では、この配布をコンテナイメージと同じ仕組みに任せる機能が alpha で入りました。内容は[公式ブログ](https://kubernetes.io/blog/2026/12/22/kubernetes-v1-38-seccomp-profiles-from-oci-registries-alpha/)で読んだもので、実際のクラスターでは動かしていません。

## Localhost の何が面倒だったか

ブログによると、Localhost プロファイルをノードに届ける方法は、ノードイメージに焼き込む、特権 DaemonSet でコピーする、Security Profiles Operator で同期する、のどれかです。ファイルが無いノードではコンテナが起動しません。

新機能では、プロファイルを OCI アーティファクトとしてレジストリに置き、Pod から参照します。バージョン管理、署名、ミラーリング、認証はイメージと同じ道具で済みます。

## Pod の書き方

`SecurityProfileOCI` feature gate を API サーバーと kubelet で有効にして、`type: OCI` を指定します。ブログのサンプルを整形すると次のとおりです。

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: deny-chmod
spec:
  restartPolicy: Never
  securityContext:
    seccompProfile:
      type: OCI
      oci:
        ref: registry.k8s.io/security-profiles-operator/seccomp-test-profiles@sha256:9b9d6cb98e5c58448c341628db6b20e7c4866abc53fbd5e1f5a938739b26fbe6
  containers:
  - name: test
    image: registry.k8s.io/e2e-test-images/busybox:1.37.0-2
    command:
    - sh
    - -c
    - touch /tmp/file && if chmod 600 /tmp/file; then echo allowed; else echo denied; fi
```

`oci.ref` はレジストリ名を含み、`sha256` / `sha384` / `sha512` の digest で固定します。タグ指定やレジストリ無しの参照は API サーバーが拒否します。完了後に `kubectl logs deny-chmod` を見ると `denied` と出る、というのが公式の確認方法です。

## 取得とマージの流れ

kubelet は Pod のサンドボックスを作る前に、ランタイムへ新しい CRI 呼び出し `PullSecurityProfile` を投げます。認証にはイメージと同じ pull secret、サービスアカウント、credential provider plugin が使われます。

```mermaid
flowchart TD
  A["kubelet"] --> B["PullSecurityProfile"]
  B --> C{"取得できたか"}
  C -->|"失敗"| D["Pending で再試行"]
  C -->|"中身が不正"| E["SecurityProfileRejected"]
  C -->|"成功"| F["ベースとの intersection"]
  F --> G["コンテナ起動"]
```

Pending のときは `SecurityProfilePullFailed` イベントが出て、イメージと同様にバックオフ付きで再試行されます。Rejected は seccomp プロファイルでない、大きすぎる、内容が不正といった場合で、再試行しても直らないため Pod が失敗します。起動後もコンテナ作成の直前（再起動など）に再取得があり、そこで失敗すると止まるのはそのコンテナだけです。

マージは intersection で、両方が許可した操作だけが許可されます。ベースはランタイムの既定プロファイルか、管理者がランタイムに設定したものです。`oci.baseProfile` に `Localhost` のプロファイルか `RuntimeDefault` を指定して差し替えることもできます。

Localhost をベースにすると既定より緩くなることがあります。ただしそれは管理者が置いたファイルで、`type: Localhost` を直接指定すれば元から許される範囲です。ブログはそう説明しています。特定のベースを強制したいなら ValidatingAdmissionPolicy を使う、とのことです。

CRI-O は、ベースが何を削ったかを `SecurityProfileMergeConstrained` という警告ログに出します。期待より厳しく効いているときの手掛かりになりそうです。

## 試す前に

ランタイムは CRI-O v1.38 以降です。containerd は対応する PR が進行中で、まだ使えません。ノードは feature gate が有効でランタイムも対応しているときだけ機能を申告し、`type: OCI` の Pod はそういうノードにだけスケジュールされます。無ければ Pending です。

自作プロファイルは ORAS で push できます。layer は `linux.seccomp` 形式の JSON 1 つ、config の media type は `application/vnd.cncf.seccomp-profile.config.v1+json` です。

```sh
oras push --image-spec v1.0 registry.example.com/profiles/app:v1 \
  --config /dev/null:application/vnd.cncf.seccomp-profile.config.v1+json \
  profile.json:application/json
```

出力された digest を `oci.ref` に入れます。push はタグでも、Pod からは digest で参照することになります。

## alpha の制約

公式の制約一覧から、導入の判断に関わるものを挙げます。

- baseline / restricted の Pod Security Standards を強制している namespace では、`type: OCI` は拒否されます。私はマルチテナントのクラスターだと、この制約でそのままでは入れにくいと思います。privileged コンテナでも使えません。
- v1.38 より古い kubelet に `nodeName` で直接割り当てると、型を知らない kubelet が seccomp なし（Unconfined）でコンテナを起動します。スケジューラ経由ならそのノードは選ばれません。ブログは、サポート対象の全 kubelet が未知の型を拒否するようになる v1.41 以降でないと beta にできない、と書いています。バージョンが混在していて `nodeName` を使う運用があるなら、ここは先に確認したいところです。
- ノードにキャッシュ済みのプロファイルは、同じ digest を参照する別の Pod にも、資格情報を再確認せずに使われます。レジストリの権限で使える人を絞っている場合は、前提が崩れます。

beta に向けて SIG Node は、AppArmor 対応、キャッシュ済みプロファイルでも Pod ごとに資格情報を確認すること、PSS の baseline / restricted での許可を計画しているそうです。

## 出典

- [Kubernetes v1.38: Seccomp profiles from OCI registries (alpha)](https://kubernetes.io/blog/2026/12/22/kubernetes-v1-38-seccomp-profiles-from-oci-registries-alpha/)
