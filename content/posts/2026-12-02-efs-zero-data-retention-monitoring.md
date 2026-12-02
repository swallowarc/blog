---
title: "ZDR のまま不正利用の監視を受けられる Enterprise Frontier Safeguards の仕組み"
date: 2026-12-02T13:01:02+09:00
slug: "2026-12-02-efs-zero-data-retention-monitoring"
categories: ["新機能"]
tags: ["Enterprise Frontier Safeguards", "Amazon Bedrock"]
---
Claude を業務で使うとき、ZDR（ゼロデータ保持）にしておけば Anthropic はプロンプトも応答も持ちません。ただ、それだと「複数のリクエストにまたがる不正利用」はどう見つけるのか、という疑問が残ります。Anthropic が 2026 年 11 月 23 日にパブリックベータを始めた Enterprise Frontier Safeguards（以下 EFS）は、この疑問への答えです。

答えは、データを持つ場所を顧客のクラウドアカウントに移すことです。入出力は暗号化されて顧客のバケットに置かれ、自動監視がそのバケットを読み、怪しいパターンが見つかると顧客に Safety Case が届きます。調べるのは顧客側の担当者です。誰でも使えるわけではなく、適格と認められた組織が、アカウントチームか[申込フォーム](https://claude.com/form/enterprise-frontier-safeguards)経由で申し込みます。

## 1 件ずつ見ていては分からないこと

従来の ZDR（公式の用語では Legacy ZDR）にも、リクエスト単位のリアルタイムな安全対策はあります。分類器が 1 件ずつ見て、有害になりうるかを判定します。足りないのは、リクエストをまたいだ視点です。

Anthropic の[発表記事](https://claude.com/ja/resources/articles/zero-data-retention-with-enterprise-frontier-safeguards)は、9 月の脅威インテリジェンスレポートの事例を挙げています。約 50 の組織を狙った作戦で、AI エージェントが攻略作業を多数のエージェントに分担させ、集めた認証情報をセッションの間で保存して再開できるようにしていた、という内容です。1 件ずつ見ると、別々の無害そうな作業に見えます。

業務で起きそうな形に置き換えると、たとえばこうです。社内の調査エージェントが、頼まれたとおり社内ドキュメントを検索する。別のリクエストで、設定ファイルから接続文字列を読む。さらに別のリクエストで、その接続文字列を使って、頼まれていない社内データベースに入る。それぞれは普通の開発作業と区別がつきませんが、並べると依頼の範囲を超えています。発表記事は、自動監視の狙いとして意図的な悪用のほかに、こうしたユーザーの意図を超えて動くエージェントを挙げています。

Anthropic の[最初の EFS 発表](https://www.anthropic.com/news/enterprise-frontier-safeguards)によると、高度な悪用は複数のセッションやアカウントに散らばるので、1 件ずつ分析して捨てるだけでは足りず、時間をまたいで突き合わせるためにデータを一定期間置く必要があります。そのため Fable 5 から 30 日保存を入れました。EFS は、その置き場所を顧客側にして ZDR と両立させたものです。

## リクエストから Safety Case の調査まで

Claude Platform（Claude API）の EFS ワークスペースを使う企業を例に、データの流れを追います。

```mermaid
flowchart LR
  A["顧客のアプリ"] --> B["Claude で推論"]
  B --> C["顧客のバケット<br/>Sealed Safety Data"]
  C --> D["自動安全監視<br/>バケットを読む"]
  D --> E["顧客のバケット<br/>Safety Case と Transcript"]
  E --> F["顧客の担当者が調査"]
  D -.-> G["Anthropic<br/>Safety Case のメタデータ"]
  F --> H["応答ファイルか API"]
  H --> G
```

図にない部分を補います。

- Sealed Safety Data は、プロンプト、応答、モデルの推論を Anthropic の形式で暗号化したものです。バケットは顧客のものですが、顧客のチームも読めません。読むのは自動監視だけです。Anthropic 側の入出力は、バケットに書き込まれたあと速やかに削除されます。
- Transcript は、入出力を人が読める形にした写しです。置くかどうかは別の設定で、置けば担当者が調査に使えます。Safety Case と同じバケットに入ります。
- Safety Case は、ID、カテゴリ（`cyber` や `bio` など）、対象メッセージの ID と Transcript の場所、送信元のワークスペースを含む JSON です。入出力は含みません。Anthropic と顧客の両方が見られるのはこのメタデータで、Anthropic 側で扱う担当者は Transcript を読めません。
- Anthropic のシステムが顧客のバケットを読み書きするときは、顧客が作ったロールを使います。S3 なら、その呼び出しが顧客の CloudTrail に残ります。
- 担当者は 7 暦日以内に `violation` か `no_violation` で応答します。氏名や証拠を Anthropic に渡す必要はありません。Safety Case ができても通知は来ないので、バケットの監視か [Safety Cases API](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/flagged-cases) のポーリングで気づくことになります。

## 「保持しない」の中身

EFS の「保持しない」には、独立した約束が混ざっています。

| 論点 | EFS での扱い |
| --- | --- |
| 保存場所 | 顧客のバケット。Anthropic も、利用するクラウドも持たない |
| 保存期間 | Sealed Safety Data は最大 28 日。顧客側のライフサイクルルールで消える |
| 鍵とアクセス権 | バケット、暗号鍵（顧客管理の鍵は任意）、アクセスポリシー、監査ログは顧客が管理 |
| 人による閲覧 | Anthropic Human Review は常にオフ。顧客の担当者だけが見る |
| 学習 | 入出力は自動安全監視にだけ使い、モデルや分類器の学習には使わない |

私は、保存をなくしたというより、保存の場所と見る人を顧客に移した設計だと思います。Legacy ZDR の定義には、法令順守や悪用対策に必要な場合は例外とあります。EFS にも同様の取り決めがあるのかは、公開の資料からは読み取れませんでした。Anthropic のセキュリティホワイトペーパー（私は読んでいません）か契約で確かめるのが確実です。

## 提供先ごとの違い

2026 年 12 月 2 日時点で、公式資料から確認できたものです。

| 提供先 | 状況 | 監視の運営 | 顧客側の保存先 |
| --- | --- | --- | --- |
| [Claude Platform](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-console) | パブリックベータ、適格な組織のみ | Anthropic | S3 または Google Cloud Storage |
| [Claude Platform on AWS](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-claude-platform-on-aws) | 設定手順が公開済み | Anthropic（私の読み） | S3 |
| [Amazon Bedrock](https://docs.aws.amazon.com/bedrock/latest/userguide/anthropic-efs-enterprise-data-controls.html) | AWS 側ではパブリックプレビュー | AWS | S3 と顧客の KMS 鍵 |
| [Claude on Google Cloud](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-claude-models-on-google-cloud-anthropic-managed) | Anthropic managed の手順が公開済み | Anthropic managed は Anthropic、Google Managed は Google | Anthropic managed は Google Cloud Storage。Google Managed は未確認 |

Claude Platform on AWS の運営主体は、資料に明記がなく、Claude Console から設定し Anthropic の AWS アカウントがロールを引き受ける作りから、そう読みました。

Bedrock は発表記事では他と並んで「利用できる」ですが、[AWS のブログ](https://aws.amazon.com/blogs/machine-learning/introducing-the-amazon-bedrock-trusted-access-api-with-anthropics-enterprise-frontier-safeguards-and-enterprise-data-controls)とドキュメントでは「パブリックプレビュー」で、API や IAM アクション名は GA 前に変わりうるとあります。すでに EFS ZDR に参加している顧客が対象で、参加するとそのアカウントの ZDR が外れます。Bedrock では、プロンプトと応答は顧客の AWS アカウントの外に出ず、AWS 内の自動監視が読みます。Microsoft Foundry は「近日対応」です。

個人向けの Claude や、すべての Enterprise 契約に EFS が使えるかは、今回の資料からは分かりません。ドキュメントは現時点で組織の内部利用向けとしていて、HIPAA readiness が有効な組織は使えません。規制への適合を Anthropic が保証する文言も、読んだ範囲にはありませんでした。

## 既存の ZDR 利用企業が確かめること

Claude Platform の資料にもとづいて 3 点です。

1. 対象ワークスペース。Legacy ZDR のワークスペースは EFS に変えられないので、新しく作って移ります。EFS はそのワークスペースの全モデル、全リクエストに効くため、一部のトラフィックだけなら分けます。Default Workspace は使えません。Batch API と Claude Managed Agents のセッションは EFS のワークスペースでは動きません。申し込むと Access Transparency が組織全体でオンになり、自分では戻せません。
2. ストレージ費用。Anthropic は EFS に課金しませんが、保存、読み書き、鍵の操作、転送は顧客のクラウドの請求です。Anthropic は自社のリージョンから読み書きするので転送費に響き、S3 なら `us-east-2` が推奨されています。バケットに書けなくなると、24 時間の猶予のあとでリクエストが拒否されることがあり、届かなかったデータは消えます。
3. Safety Case の調査担当。応答は 7 日以内で、通知は来ません。24 時間 365 日の体制は求められておらず、毎営業日に誰かが見るキューへ流せばよいと FAQ にあります。応答がないまま 7 日が過ぎると、アクセス停止になることがあります。

## 出典

- [Zero data retention with Enterprise Frontier Safeguards is now in beta（Anthropic、2026-11-23）](https://claude.com/ja/resources/articles/zero-data-retention-with-enterprise-frontier-safeguards)
- [Developing Enterprise Frontier Safeguards with our customers（Anthropic）](https://www.anthropic.com/news/enterprise-frontier-safeguards)
- [Enterprise Frontier Safeguards（Claude Platform Docs）](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/overview)
- [Enterprise Frontier Safeguards FAQ](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/faq)
- [Customer-owned storage](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/customer-owned-storage)
- [Review Safety Cases](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/flagged-cases)
- [Human Review and Access Transparency](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/human-review-and-access-transparency)
- [Set up EFS on Claude Platform](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-console)
- [Set up EFS on Claude Platform on AWS](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-claude-platform-on-aws)
- [Set up EFS on Claude Models on Google Cloud (Anthropic managed)](https://platform.claude.com/docs/en/manage-claude/enterprise-frontier-safeguards/setup-claude-models-on-google-cloud-anthropic-managed)
- [Introducing the Amazon Bedrock Trusted Access API with Anthropic's EFS and EDC（AWS ブログ）](https://aws.amazon.com/blogs/machine-learning/introducing-the-amazon-bedrock-trusted-access-api-with-anthropics-enterprise-frontier-safeguards-and-enterprise-data-controls)
- [EFS and EDC on Amazon Bedrock（AWS ドキュメント、パブリックプレビュー）](https://docs.aws.amazon.com/bedrock/latest/userguide/anthropic-efs-enterprise-data-controls.html)
