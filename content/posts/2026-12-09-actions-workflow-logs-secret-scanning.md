---
title: "GitHub Actions のログに残った秘密情報を、シークレットスキャンが拾うようになった"
date: 2026-12-09T08:31:40+09:00
slug: "2026-12-09-actions-workflow-logs-secret-scanning"
categories: ["新機能"]
tags: ["GitHub Actions", "GitHub Secret Protection"]
---
Actions のログに秘密情報が出ても、マスキングが伏せてくれるから大丈夫だと思っていました。2026-12-08 に GitHub が、ワークフローログ向けのシークレットスキャンを一般提供にしたので、[changelog](https://blog.github.com/changelog/2026-12-08-secret-scanning-alerts-for-github-actions-workflow-logs/) を読んで、マスキングとの役割の違いを確かめました。

## 拾うのは、マスキングを抜けた値だけ

マスキングは今回の新機能ではなく、契約の有無に関係なく全員に効いています。ログを保存する前に、ジョブに渡したシークレット、`GITHUB_TOKEN`、`add-mask` で登録した値、形式から判別できる認証情報を伏せます。形式で判別できるものの例として、changelog は GitHub の PAT、npm の `npm_` トークン、NuGet の `oy2` キー、Azure のストレージや Cosmos DB のキーを挙げています。網羅した一覧ではなく、例です。

スキャンはその後ろに立ちます。実行が完了したときにログを調べ、伏せられずに残った対応プロバイダーのシークレットをアラートにします。境目はこうなります。

```mermaid
flowchart TD
  A["ログに出た値"] --> B{"マスキングの対象か"}
  B -->|はい| C["伏せ字になる。アラートなし"]
  B -->|いいえ| D{"対応プロバイダーの形式か"}
  D -->|はい| E["アラートが作られる"]
  D -->|いいえ| F["検出されない"]
```

右下の「検出されない」に入るものが意外と多いです。汎用パターン、カスタムパターン、AI 検出のシークレットは、このスキャンに含まれないと changelog に書かれています。

マスキングを抜けるのは、たとえばシークレットを base64 にしたり JSON に埋め込んだりして出力した場合だろうと私は考えています。登録済みの文字列と一致しなくなるからです。ただ、これは changelog には書かれておらず、試してもいません。

## 有効にする

GitHub Enterprise Cloud で、GitHub Secret Protection か GitHub Advanced Security を契約している必要があります。Enterprise owner が、Enterprise 設定の Policies > Advanced Security で「Secret scanning for Actions workflow logs」の「All repositories」を Enabled にします。

既定はオフで、シークレットスキャンが有効なリポジトリにだけ適用されます。公開リポジトリ向けの無料のスキャンには含まれません。また、スキャンされるのは有効にしたあとに完了した実行だけで、過去のログは調べてもらえません。

## アラートが出たら

リポジトリのアラート一覧を `location:actions-logs` で絞り込むと見つかります。アラートはログから値を消しません。認証情報をローテーションし、同じワークフローの他の実行にも漏れがないかを見る必要があります。

もう一つ、private / internal リポジトリには、1 ワークフローにつきシークレット種別ごとに最大 10 件という上限があります。閉じたアラートも数えられ、公開リポジトリには上限がありません。10 件を超えた分のアラートは作られないので、同じ原因で漏れ続けているワークフローは、アラートの数では被害の大きさが測れません。件数が頭打ちになっていたら、実行ログを直接見に行くほうがよさそうです。

## 出典

- [Secret scanning for GitHub Actions workflow logs is generally available（GitHub Changelog、2026-12-08）](https://blog.github.com/changelog/2026-12-08-secret-scanning-alerts-for-github-actions-workflow-logs/)
