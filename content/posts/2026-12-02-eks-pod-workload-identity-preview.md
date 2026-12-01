---
title: "EKS の Pod が IAM ロールとは別に「自分の ID」を持てるようになった（プレビュー）"
date: 2026-12-02T08:32:22+09:00
slug: "2026-12-02-eks-pod-workload-identity-preview"
categories: ["新機能"]
tags: ["Amazon EKS", "AWS IAM", "SPIFFE"]
---
EKS で、複数の Pod に同じ IAM ロールを使わせている構成はよくあると思います。この場合、S3 のバケットポリシーなどのリソース側は、呼んできたのがどの Pod かを区別できません。CloudTrail に残るのもロールのセッションまでです。2026-12-01 に発表された [EKS の agent and workload identity](https://aws.amazon.com/about-aws/whats-new/2026/12/eks-supports-iam-for-agents-preview/)（プレビュー）は、ロールとは別に Pod ごとの ID を発行して、この区別をできるようにする機能です。名前に agent と付いていますが、AI エージェントに限らない Pod 一般の話です。[IAM 側の発表](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/)とユーザーガイドまで読みました。

## ID は SPIFFE ID で、IAM が発行する

ID の形は SPIFFE ID という URI です。[EKS のユーザーガイド](https://docs.aws.amazon.com/eks/latest/userguide/pod-identity-workload-identity.html)にある例は次のとおりです。

```text
spiffe://payments-prod.111122223333.aws.internal/us-east-1/eks/prod-cluster-1/ns/payments/sa/checkout-sa
```

発行の流れはこうです。EKS が、クラスター名、名前空間、サービスアカウント、Pod 名、Pod UID、ノード名といった事実を Pod について確認して IAM に渡します。IAM は、事前に作ったテンプレートの条件に合う Pod にだけ ID を発行します。ID は各ノードの Pod Identity エージェント経由で Pod に届きます。

届く資格情報は 3 種類です。

- SigV4 に ID を添えたもの。AWS SDK が今使っている経路で届くので、アプリのコード変更は要らないとガイドにあります。添えられる中身の細かい形式は、私が読んだ範囲には書かれていませんでした。
- X.509 証明書。Pod 同士の mTLS に使います。署名には AWS Private CA が要るので、自分で用意します。
- JWT。外部の API や SaaS に見せる用です。こちらは署名を AWS がやってくれるので、用意するものはありません。

## バケットポリシーで Pod を区別できる

使い道として一番わかりやすいのは、ガイドの手順にある S3 の例です。バケットポリシーの条件に `aws:OriginIdentity/Subject` と `aws:OriginIdentity/Issuer` を書くと、特定のサービスアカウントの Pod にだけ `s3:GetObject` を許可できます。同じロールを使う別のサービスアカウントの Pod は `AccessDenied` になる、とガイドにあります。ロールを共有していても、リソース側で弾けるわけです。

有効化は、Pod Identity の関連付けにこの設定を足します。

```sh
aws eks update-pod-identity-association \
  --cluster-name prod-cluster-1 \
  --association-id <association-id> \
  --workload-identity-config '{
    "enabled": true,
    "templateArn": "arn:aws:iam::111122223333:workload-identity-template/eks-prod-1",
    "providerArn": "arn:aws:iam::111122223333:workload-identity-provider/payments-prod"
  }'
```

その前に IAM で provider（信頼ドメイン）とテンプレートを作り、ロールの信頼ポリシーに `sts:SetContext` を足します。ID は Pod の作成時に付くので、有効にしたあとは `kubectl rollout restart` などで Pod を作り直す必要があります。

## 前提と制限

私はこの機能を実際には動かしていません。以下はガイドの記載で、プレビューなので変わる可能性があります。

動かす前に必要なもの:

- Pod Identity エージェントのアドオン v1.5.0-eksbuild.3 以降。Auto Mode なら 2026-11-18 以降の AMI
- ノードは AL2023 か Bottlerocket。AL2 は非対応
- ノードのロールに `sts:GetTrustBundles` を足す
- IMDS のホップ制限を 1 にする。Pod がノードのロールを横取りして、自分の ID を使わなくなるのを防ぐためとガイドにあります

設計で効いてくるもの:

- ID はデフォルトではサービスアカウント単位です。同じサービスアカウントの Pod は同じ ID になるので、ワークロードごとにサービスアカウントを分けるのが前提です。Pod 名まで入れたいときはカスタムテンプレートにします
- IRSA や既存の Pod Identity を置き換えるものではなく、上に重ねる機能です。ID ありの Pod となしの Pod は同じクラスターに同居できます
- 別アカウントのロールを引き受ける用途と、他クラウドの ID システムへの直接フェデレーションは、今は未対応です
- 外部のシステムは、この ID を自動では信頼しません。受け取る側で発行元を信頼する設定が要ります

料金は EKS 側では追加なしで、Bahrain と UAE を除く商用リージョンで使えます。

## 私の見方

発表文は AI エージェントを前面に出していますが、ガイドを読んで使い道がはっきりしたのは「ロールを共有する Pod を、リソース側のポリシーで区別できる」という点でした。試すなら、ロールを共有している既存のワークロードを 1 つ選び、専用のサービスアカウントに分けられるかを確かめるところからだと思います。そこが分けられないと、ID を付けても Pod 同士が区別できないままです。

## 出典

- [Amazon EKS announces support for agent and workload identity (Preview)](https://aws.amazon.com/about-aws/whats-new/2026/12/eks-supports-iam-for-agents-preview/)
- [AWS Identity and Access Management (IAM) announces support for agent and workload identity (preview)](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/)
- [Give agents and workloads in EKS a verifiable identity with IAM for agents（EKS ユーザーガイド）](https://docs.aws.amazon.com/eks/latest/userguide/pod-identity-workload-identity.html)
- [IAM for agents（IAM ユーザーガイド）](https://docs.aws.amazon.com/IAM/latest/UserGuide/iam-for-agents.html)
