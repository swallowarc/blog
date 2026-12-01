---
title: "同じ IAM ロールを使う 2 つの Pod を、AWS はどう見分けるのか"
date: 2026-12-02T08:06:06+09:00
slug: "2026-12-02-iam-agent-workload-identity-eks"
categories: ["新機能"]
tags: ["AWS IAM", "Amazon EKS", "SPIFFE"]
---
EKS 上で、請求データを日次集計するワークロードと、請求状況を調べる AI エージェントが、同じ IAM ロールで動いているとします。ある S3 バケットは日次集計だけに読ませたく、あとから誰が読んだかも確認したい。ロールが同じだと、S3 から見えるのはロールだけです。12 月 1 日に[プレビュー発表された Agent and workload identity](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/) は、ロールとは別に、ワークロードの名前をセッションに載せる仕組みです。ただ、この要件だけなら従来の IAM でもかなりできるので、まずそこから確認します。

## 従来の設計

ロールをワークロードごとに分けるなら、識別の単位はロールです。ロールを作って信頼ポリシーを書くのは自分たちで、S3 はロール ARN を信頼します。ワークロードが増えるとロールとポリシーも増えます。

ロールを共有するなら、セッション側の属性で見分けます。ロールセッション名もセッションタグも、AssumeRole を呼ぶ側が値を決めるので、呼ぶ側を信頼できる範囲でしか信頼できません。

EKS Pod Identity は、この呼ぶ側が EKS です。[EKS は cluster 名、namespace、service account、Pod 名、Pod UID をセッションタグとして自動で付けます](https://docs.aws.amazon.com/eks/latest/userguide/pod-id-abac.html)。Pod 自身は値を変えられません。冒頭の 2 つが別々の service account で動いているなら、バケットポリシーで `aws:PrincipalTag/kubernetes-service-account` を条件にすれば、今でも片方だけに読ませられます。

## 新しく増えるもの

タグは属性の束で、複数の条件を自分で組み合わせて名前の代わりにします。新機能では `spiffe://.../ns/payments/sa/checkout-sa` のような 1 本の名前（Subject）と発行元（Issuer）がセッションに載ります。名前の付け方は、組織が作るプロバイダとテンプレートで決めます。[公式の説明](https://docs.aws.amazon.com/IAM/latest/UserGuide/agent-workload-identity.html)では、ロールは何ができるかを決め、ID はどのワークロードがそのロールを使っているかを示します。ロールの信頼ポリシーは変更不要です。

## 発行から記録まで

```mermaid
sequenceDiagram
participant P as Pod
participant E as EKS
participant T as STS
participant S as S3
P->>E: 認証情報を要求
E->>T: Pod の属性とテンプレートを送る
Note over T: 条件を評価して名前を作る
T-->>E: 名前つきのロールセッション
E-->>P: 一時クレデンシャル
P->>S: GetObject
Note over S: Subject と Issuer を評価
```

[EKS の仕様](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-eks.html)では、EKS が Pod の service account トークンを検証し、Pod spec も自分で読みます。STS は、テンプレートに付けた[attestation policy](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-attestation-policies.html)（どのクラスタ、namespace の Pod に名前を出すか）を、認証情報を更新するたびに評価します。

名前の単位はテンプレートで決まります。既定ではリージョン、クラスタ、namespace、service account から作られるので、同じアプリの Pod を 2 つに増やしても識別子は同じです。違うのはロールセッションで、CloudTrail では session ARN に Pod 名が入ります。Pod ごとに分けたいときは、パターンの末尾を Pod UID か Pod 名にしたテンプレートを作ります。

つまり冒頭の 2 つが同じ service account を使っていると、既定のままでは見分けられません。どちらの方式でも、service account を分けることが前提です。

## S3 のポリシーと CloudTrail

S3 側は、[公式のはじめかた](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-getting-started.html)にある書き方になります。

```json
{
  "Sid": "AllowCheckoutWorkload",
  "Effect": "Allow",
  "Principal": "*",
  "Action": "s3:GetObject",
  "Resource": "arn:aws:s3:::amzn-s3-demo-bucket/*",
  "Condition": {
    "StringEquals": {
      "aws:PrincipalAccount": "111122223333",
      "aws:OriginIdentity/Subject": "spiffe://111122223333.aws.internal/us-east-1/eks/prod-cluster-1/ns/payments/sa/checkout-sa",
      "aws:OriginIdentity/Issuer": "arn:aws:iam::111122223333:workload-identity-provider/payments-prod"
    }
  }
}
```

名前は IAM のプリンシパルではないので、Principal ではなく Condition に書きます。Subject は Issuer と組で書きます。識別子は発行元の中でだけ一意だからです。`aws:PrincipalAccount` は、`Principal: "*"` が S3 のブロックパブリックアクセスに公開と判定されないようにする条件です。

この Allow が保証するのは「この名前のセッションは読める」までです。ロール自身が S3 の読み取り権限を持っていれば、もう片方も読めてしまうと私は理解しています（通常の IAM の評価ルールからの推測で、公式のこの例には書かれていません）。「だけに読ませる」には、公式のはじめかたにあるように、Subject が違うものへの Deny を足します。その Deny は、識別子を持たないセッションにも当たります。つまり管理者の読み取りも止まるので、試すならテスト用のバケットです。

監査では、AssumeRole と、そのセッションの各呼び出しの `userIdentity.onBehalfOf` に subject、issuer、テンプレート ARN が入ります。S3 の GetObject はデータイベントなので、証跡で有効にしていないと残りません。同じロールを使った識別子は、AssumeRole を roleArn で絞って subject ごとに数えれば出ます（[公式のクエリ例](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-logging-monitoring.html)）。実機では試していないので、ログの実物は載せません。

## 社内 API も呼ぶとき

集計ワークロードが社内 API も呼ぶなら、同じ名前を別の形で出します。

- JWT-SVID: `sts:GetWebIdentityToken` で取る短命な JWT。sub が識別子で、aud は 1 つ。有効期間は 60〜3,600 秒です。
- X.509-SVID: `sts:GetCertificate` で取る証明書。URI SAN が識別子で、署名は自分の AWS Private CA です。

[公式](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-authenticate-external.html)の整理では、S3 を呼ぶときの認証は AWS が署名で行い、社内 API の認証は受け手が行います。受け手は JWT なら発行元の issuer URL か JWKS を、mTLS ならトラストバンドルの CA 証明書を設定します。そのうえで署名、iss、aud、期限を確認し、sub か URI SAN で認可します。AWS への問い合わせは要りません。

## どこで効くか

減る作業は、ロールをワークロードごとに増やすことと、社内 API 向けの静的な API キーの管理です。S3 と社内 API の監査も、同じ識別子で追えます。足される作業は、プロバイダとテンプレートの命名設計、attestation policy、Private CA（X.509 を使うなら）、受け手側の信頼設定、そして Pod Identity Agent アドオン v1.5.0-eksbuild.3 以降の導入です。

専用ロールが数個で AWS の中だけなら、タグとロール分割のほうが軽いと私は思います。エージェントが数十、数百と増え、名前の規則を組織で統一したいなら、テンプレート 1 つで全部に名前が付く側が楽になります。AI でないバッチやサービスでも事情は同じで、識別子は EKS が証明した cluster や service account から作られ、中身が AI かどうかは関係しません。

プレビューの制約で効いてくるのは次の 3 点です。ポリシーを変えても、動いている Pod は最大 6 時間ほど古い名前を持ち続けます。EKS の X.509 は 12 時間固定で、失効できません。Private CA は別料金です。Istio はサイドカーモードだけ、AgentCore Gateway は JWT-SVID だけの対応です。

エージェントに依頼した人の身元は別の話で、IAM Credential Broker と Enterprise-Managed Authorization がそれぞれ別の課題を扱います。これは発表文の紹介だけを読んでいます。

## 出典

- [AWS What's New（英語）](https://aws.amazon.com/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/) / [日本語版](https://aws.amazon.com/jp/about-aws/whats-new/2026/12/aws-iam-agent-workload-identity/)
- [IAM for agents](https://docs.aws.amazon.com/IAM/latest/UserGuide/iam-for-agents.html)
- [Agent and workload identity](https://docs.aws.amazon.com/IAM/latest/UserGuide/agent-workload-identity.html)
- [Control access with agent and workload identity](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-control-access.html)
- [Amazon EKS（IAM User Guide）](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-eks.html)
- [Write attestation policies](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-attestation-policies.html)
- [Authenticate to services outside AWS](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-authenticate-external.html)
- [Logging and monitoring](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-logging-monitoring.html)
- [Getting started](https://docs.aws.amazon.com/IAM/latest/UserGuide/workload-identity-getting-started.html)
- [Grant Pods access to AWS resources based on tags（EKS User Guide）](https://docs.aws.amazon.com/eks/latest/userguide/pod-id-abac.html)
