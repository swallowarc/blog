---
title: "Claude Agent SDK で disconnect() 時に消えるサブエージェントの結果を、wait_for_background_agents で待つ"
date: 2026-12-16T07:32:54+09:00
slug: "2026-12-16-agent-sdk-wait-for-background-agents"
categories: ["新機能"]
tags: ["Claude Agent SDK", "OpenTelemetry"]
---
cron やスクリプトから Claude Agent SDK を 1 回呼んで終わらせる作りだと、ResultMessage が来たところでループを抜けて `disconnect()` するのが普通です。Python 版の [v0.2.194](https://github.com/anthropics/claude-agent-sdk-python/releases/tag/v0.2.194) は、この流れで起きる取りこぼしに対応するオプション `wait_for_background_agents` を追加しました。

## 何が変わるか

リリースノートによると、有効にした場合、`receive_response()` は ResultMessage のあとも、バックグラウンドのサブエージェントが動いている間は読み続け、終わった順に結果を返します。有効にしない場合は、Claude が起動したバックグラウンド作業が `disconnect()` で黙って失われることがある、とのことです。

1 回呼んで終わるスクリプトは、ループを抜けた直後に切断します。ResultMessage の時点でまだサブエージェントが走っていれば、その結果は届く前に接続が閉じます。このオプションは、そこを塞ぐものです。

注意点が二つあります。

- 待ちの上限は、リリースノートに書かれていません。サブエージェントが終わらないとき、読み続けるのか打ち切るのかは確認できていないので、有効にするなら呼び出し側で全体のタイムアウトを持っておくのが安全です。
- オプションを渡す先のクラスも、リリースノートには書かれていません。私は実行して確かめていません（CLI と API キーが要るためです）。

同じリリースには、無人運転に関係する変更がほかに二つあります。

- `disconnect()` を `receive_response()` / `receive_messages()` のループの途中で呼んでも、`anyio.ClosedResourceError` が出なくなりました。別タスクのタイムアウトで切断する作りなら、この例外を握りつぶすコードが要らなくなります。
- `ask_when_auto_mode_cannot_check` は、auto パーミッションモードで CLI が安全確認に届かないとき、確認が要るツール呼び出しを拒否する代わりに `can_use_tool` へ回すオプションです。既定はオフです。無人運転では `can_use_tool` の向こうに人がいないので、オンにするなら、そこで何を返すかを先に決める必要があります。既定のまま拒否に倒れるほうが、cron では安全側です。

## 余談: API tracing でトークンを集計するとき

Claude API 自体の OpenTelemetry tracing（Agent SDK が CLI 経由で出す `claude_code.*` の span とは別物です）では、使用量の属性が付く span が複数あり、全部足すと二重計上になります。公式の[ガイド](https://platform.claude.com/docs/en/manage-claude/opentelemetry)に従うと、API 側の span で足すものは次のとおりです。

```mermaid
flowchart TD
    A["API 側の span を集計"] --> B["Messages API"]
    A --> C["Managed Agents"]
    B --> B1["messages.create か model_request の片方"]
    B1 --> B2["compaction があれば compaction も足す"]
    C --> C1["model_request と outcome_evaluation"]
```

SDK 側の span で数える場合は、`anthropic.messages.create` を足し、compaction があれば `anthropic.usage.compaction.*` の属性も足します。SDK 側と API 側はどちらも `anthropic.messages.create` という名前なので、kind（SDK が `CLIENT`、API が `SERVER`）で区別します。`gen_ai.usage.input_tokens` にはキャッシュの読み書きが含まれるので、キャッシュの属性は足しません。span ごとの属性は[span リファレンス](https://platform.claude.com/docs/en/api/opentelemetry/spans)にあります。

12/16 付けのリリースノートに、advisor tool の呼び出しに `anthropic.model_request` span が付くこと、Managed Agents の compaction が tracing の対象になることが載っている、と聞いています。ただ、私が開いた[リリースノート](https://platform.claude.com/docs/en/release-notes/overview)は 12/14 までで、この項目を確認できていません。span リファレンスでは、`anthropic.compaction` は Messages API のリクエスト限定と読めます。Managed Agents の集計に compaction を足す前に、実際のトレースで span が出ているかを見てください。

## 出典

- [claude-agent-sdk-python v0.2.194 リリースノート](https://github.com/anthropics/claude-agent-sdk-python/releases/tag/v0.2.194)
- [OpenTelemetry tracing for the Claude API（Counting tokens）](https://platform.claude.com/docs/en/manage-claude/opentelemetry)
- [OpenTelemetry span reference](https://platform.claude.com/docs/en/api/opentelemetry/spans)
- [Claude Platform release notes](https://platform.claude.com/docs/en/release-notes/overview)
- [Agent SDK の Observability](https://code.claude.com/docs/en/agent-sdk/observability)
