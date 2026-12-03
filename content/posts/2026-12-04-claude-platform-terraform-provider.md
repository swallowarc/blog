---
title: "Claude Platform の Terraform provider で、ワークスペースと CI 用の ID をコードにする"
date: 2026-12-04T07:34:48+09:00
slug: "2026-12-04-claude-platform-terraform-provider"
categories: ["新機能"]
tags: ["Terraform", "Claude Platform", "GitHub Actions"]
---
Claude Platform のワークスペースやサービスアカウントは、これまで Console を手でぽちぽちして作るものでした。2026-12-03 のリリースノートで、これを Terraform で管理できる provider が beta として出ています（[リリースノート](https://platform.claude.com/docs/en/release-notes/overview#december-3-2026)）。公式ドキュメントを読んだので、何ができて、どこで引っかかりそうかをまとめます。先に断っておくと、実際に apply して動かしてはいません。以下はすべてドキュメントに書いてある内容の整理です。

## 管理できるもの

リソースは 2 系統に分かれています（[挙動の解説](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/behavior)）。

- 組織リソース: ワークスペースとそのメンバー、サービスアカウント、Workload Identity Federation（WIF）の issuer と rule、外部の暗号鍵、OpenTelemetry の送信先。Admin API を呼びます。
- Managed Agents 系リソース: エージェント、環境、vault、スキル、メモリストア、スケジュール実行の deployment など。provider が認証したワークスペースの中に作られます。

要件は Terraform 1.11 以上と `ant` CLI です（[Get started](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform)）。provider の source は `anthropics/anthropic` だけが公式です。provider ブロックには `organization_id` が必須で、plan のたびに認証情報がその組織のものか確認され、違えば止まります。別の組織に誤って apply する事故への備えです。

## GitHub Actions 用の ID を作る

公式の例は「チームのワークスペースと CI 用の ID」です（[認証のページ](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/authentication#example-a-teams-workspace-and-ci-identity)）。ワークスペース、サービスアカウント（`workspace_developer` としてそのワークスペースに所属させる）、GitHub の issuer（`https://token.actions.githubusercontent.com`）、rule を宣言します。肝は rule の match です。

```hcl
match = {
  claims = {
    repository_id       = var.github_repository_id
    repository_owner_id = var.github_repository_owner_id
    ref                 = "refs/heads/main"
    event_name          = "push"
  }
}
oauth_scope = "workspace:developer"
```

subject ではなく claims で縛るのは、GitHub Actions が subject を複数の形式で書くからだと、例のコメントにあります。名前でなく数値の ID を使うのは、改名や削除のあとで他人が同じ名前を取れるからです。GitHub の issuer は全ユーザー共通なので、リポジトリを絞らない rule は、理屈の上では他人のリポジトリのトークンも通してしまいます。GitHub Actions や GitLab.com では API がそういう rule を拒否しますが、他の issuer ではその検査に頼れないそうです。ID は `gh api repos/<owner>/<repo> --jq '.id, .owner.id'` で取れます。

## 組織の権限は CI に持たせない

API 経由で作れる rule の `oauth_scope` は `workspace:developer` と `workspace:inference` だけで、`org:admin` の rule は Console で作ります。ドキュメントは、長期有効な組織管理者の資格情報を共有ランナーに置くなとも書いています（[認証のページ](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/authentication#organization-credentials)）。そこで、公式の例の流れはこうなります。

```mermaid
flowchart LR
  A["人が端末でログイン<br/>--scope org:admin"] --> B["初回の apply"]
  B --> C["ワークスペース / サービスアカウント<br/>issuer / rule"]
  D["GitHub Actions"] -->|"OIDC トークンを交換"| C
  D --> E["ワークスペース内のリソースを apply<br/>workspace:developer"]
```

必要な資格情報の対応は次のとおりです（[資格情報の一覧](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/behavior#credentials-for-each-resource)）。

| 管理するもの | パイプライン（federation） | 手元の端末 |
|---|---|---|
| Managed Agents 系 | `workspace:developer` の rule | `ant auth login`（既定のスコープ） |
| 組織リソース | `org:admin` の rule | `ant auth login --scope org:admin` |

### パイプラインではプロファイルを使う

CI では federation の環境変数ではなく、プロファイル（設定ディレクトリの `configs/<name>.json`）を書いて `ANTHROPIC_PROFILE` で指します。`terraform apply` が plan 用と apply 用の 2 回接続するのに、GitHub Actions の ID トークンは API が既定で 1 回しか受け付けないからです。プロファイルなら 1 回目で得たアクセストークンが保存され、2 回目はそれを使えます（トークンの再利用は `jti_reused` で失敗します。[WIF の解説](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation#token-lifetime-and-refresh)）。

もう一つ、環境に `ANTHROPIC_API_KEY` が残っていると、警告なしでそれが federation より優先されます。探索順では provider ブロックの指定が最上位で、環境変数の API キー、トークン、`ANTHROPIC_PROFILE`、federation の環境変数、アクティブなプロファイルと続きます。CI のジョブや手元のシェルでは、キーを unset しておくのが確実です。

## 運用で効いてきそうなこと

まず、取り返しがつかない操作の話から。

- destroy の多くはアーカイブで、元に戻せません。ワークスペースを destroy すると、その Developer API キーも恒久的にアーカイブされます。
- `deletion_protection` は既定で `true` で、import したリソースも同じです。保護を外す apply と destroy は、同じ apply ではできません（state の値を読むため）。

次に、構成の組み方に響く話です。

- Terraform が作ったワークスペースの中身は、同じ apply では管理できません。provider が plan の前に認証し、認証情報がワークスペースを決めるからです。構成を 2 つに分け、後ろの provider ブロックに `workspace_id` を書いておくと、別のワークスペースの認証情報で走ったときに止まります。
- 外部で加えられた変更が plan に出ないことがあります。たとえば rule を別のワークスペースで有効にされても、通常の `terraform plan` は差分なしで、`plan -refresh-only` で初めて見えます。

あとは、state には構成が平文で入ること（秘密情報は入りませんが、誰がどのサービスアカウントで動けるかは分かります）と、beta なので引数が変わりうることです。後者は lock ファイルをコミットして、追従する時期を自分で選ぶよう勧められています。

## 私が気になった点

provider 自身も WIF で認証するので、最初の 1 本の rule は人が手で作るしかありません。「コードで全部管理できる」と読むと、この初回の手作業を見落とします。導入するなら、最初の手順書に先に書いておくところだと思います。

## 出典

- [Claude Platform リリースノート（2026-12-03）](https://platform.claude.com/docs/en/release-notes/overview#december-3-2026)
- [Terraform provider（Get started）](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform)
- [Authenticate the Terraform provider](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/authentication)
- [How the Terraform provider behaves](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/terraform/behavior)
- [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/workload-identity-federation)
