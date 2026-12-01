---
title: "Claude Managed Agents が Amazon Bedrock で使えるようになった"
date: 2026-12-02T07:32:39+09:00
slug: "2026-12-02-claude-managed-agents-on-bedrock"
categories: ["新機能"]
tags: ["Claude Managed Agents", "Amazon Bedrock"]
---
[Claude Platform のリリースノート](https://platform.claude.com/docs/en/release-notes/overview#december-1-2026)に、12 月 1 日付で「Claude Managed Agents を Amazon Bedrock でベータ提供した。AWS が運用して利用料も AWS が請求し、アクセス制御は AWS IAM」という 1 行が出ました。これだけだと、どこで何が動くのかがわからないので、Anthropic のドキュメントで裏を取りました。ただ、私が開いたリリースノートは 11 月 30 日分までしか出ておらず、この項目自体は読めていません。以下は、同じ日に更新されたらしい [Managed Agents の概要](https://platform.claude.com/docs/en/managed-agents/overview)と [Bedrock のページ](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock#claude-managed-agents)に基づいています。

Managed Agents は、エージェントのループとツール実行、セッション履歴の保持までを預けるサービスです。Bedrock 版ではそのサービス本体を AWS が運用し、リクエストは AWS の認証情報で署名して Bedrock に送ります。bash やファイル操作といった組み込みツールは、自分の AWS アカウントの中か自分のマシンで動く、とドキュメントにあります。つまり、エージェントの制御は AWS に任せつつ、コードを実行する場所は自分の側に置けます。

ツールを Amazon Bedrock AgentCore Runtime で動かす場合の構成は、ドキュメントによるとこうなります。

```mermaid
flowchart LR
    A["自分のアプリ"] -->|"AWS 認証情報で署名"| B["Bedrock 上の Managed Agents"]
    B --> C["AgentCore Runtime（自分の AWS アカウント）"]
    B --> D["AgentCore Gateway"]
    D --> E["MCP ツール"]
    F["EventBridge"] -->|"定時実行"| B
```

Runtime ではセッションごとに専用のコンテナが割り当てられます。MCP ツールへは Gateway を通り、アクセスは自分で定義した IAM ロールで決まります。定時実行は EventBridge です。

## Claude を AWS から使う道は 3 つある

Managed Agents を使える入口は、運用者と請求先で見ると次の 3 つです。Claude Platform on AWS は AWS 上の窓口ですが、運用するのは Anthropic です。

| 経路 | 運用するのは | 請求 |
|---|---|---|
| Amazon Bedrock（今回） | AWS | AWS |
| [Claude Platform on AWS](https://platform.claude.com/docs/en/build-with-claude/claude-platform-on-aws) | Anthropic | AWS Marketplace |
| Claude API | Anthropic | Anthropic |

概要ページによると、どれも beta で、プラットフォームごとに機能やセッションの挙動が少し違います。Bedrock 版と Anthropic 運用の API との差分は、Anthropic のページには書かれておらず、AWS のドキュメントを見るよう案内されています。私はその AWS 側のページを読んでいないので、API の差分と料金はわかりません。

## 古い比較記事に注意

「Managed Agents は Bedrock のようなパートナー運用のクラウドでは使えない」と書いた[比較記事](https://www.runtm.com/compare/claude-managed-agents-vs-bedrock-agentcore)があります。今回の更新で、これは当てはまらなくなりました。Bedrock では無理という前提で構成を考えていたなら、見直す余地があります。

## 範囲

使えるリージョンは 14 で、東京（ap-northeast-1）を含みます。同じページの Messages API は 27 リージョンで使えるので、それより狭いです。

データの扱いには注意が要ります。概要ページは、Managed Agents は会話履歴やサンドボックスの状態をサーバー側に保存するため、Zero Data Retention と HIPAA の BAA の対象外だと書いています。これは Claude API 側の説明で、Bedrock 版でも同じかは確認できていません。データの扱いが要件なら、AWS のデータ保護のページで確かめてから決めたほうが安全です。

試すなら、[クイックスタート](https://platform.claude.com/docs/en/managed-agents/quickstart)でエージェント、環境、セッション、イベントの 4 つの概念を押さえ、AWS を使う場合は各プラットフォームの手順に読み替える流れです。

## 出典

- [Claude Platform release notes](https://platform.claude.com/docs/en/release-notes/overview#december-1-2026)
- [Claude Managed Agents overview](https://platform.claude.com/docs/en/managed-agents/overview)
- [Claude in Amazon Bedrock (bedrock-mantle)](https://platform.claude.com/docs/en/build-with-claude/claude-in-amazon-bedrock#claude-managed-agents)
- [Get started with Claude Managed Agents](https://platform.claude.com/docs/en/managed-agents/quickstart)
- [Claude Managed Agents vs AWS Bedrock AgentCore（runtm.com）](https://www.runtm.com/compare/claude-managed-agents-vs-bedrock-agentcore)
