---
title: "OpenAI Agents SDK 0.30 で、実行中のエージェントに修正を送れるようになった"
date: 2026-12-26T09:34:01+09:00
slug: "2026-12-26-agents-sdk-live-input-and-reasoning-resume"
categories: ["まとめ"]
tags: ["OpenAI Agents SDK", "Hermes Agent"]
---
エージェントに仕事を頼んだ直後に、「開始は 18 時じゃなくて 19 時だった」と気づくことがあります。12 月 24 日に出た OpenAI Agents SDK 0.30.0 には、そういうときに動いているランへ追加の依頼や修正を送る `RunInputQueue` が入りました。同じ版には、24 時間の推論期限が切れたあとで続きから再開する仕組み（ベータ）もあります。この 2 つを中心に書いて、あとに 0.29.0 の A2A と、Hermes Agent の cron の話を短く付けます。

## 実行中のランに追加の依頼と修正を送る

[ドキュメント](https://openai.github.io/openai-agents-python/running_agents/#send-input-to-an-active-run)の例は、「読書会は 18 時開始と告知して」と頼んだあとで時刻を直す場面です。

```python
updates = RunInputQueue()
result = Runner.run_streamed(
    Agent(name="Editor"),
    "Announce that book club starts at 6 PM.",
    run_config={"input_queue": updates},
)
updates.steer("Start at 7 PM instead.")
```

送り方は 2 つあります。

- `add_input(text)` は追加の依頼です。いま処理中のリクエストは完了させ、次のモデル呼び出しで渡します。最終回答が出たあとでも渡せます
- `steer(text)` は修正です。開いているリクエストを、やり直しても問題がなければ中断して送り直します。問題が出る場合は、中断せずに次の呼び出しへ回します

「問題が出る場合」とは、ドキュメントによると、hosted tool が絡むときや変更可能な会話のときです。開始済みのツールは `steer` でも止まりません。中断したリクエストも `max_turns`（1 回のランで許すモデル呼び出しの回数）に数えられ、トークン使用量が報告されないまま課金されることもあるそうです。

0.30.0 を入れて、キューの動きを API キーなしで試しました。

```python
q = RunInputQueue()
q.add_input("Include Room 2.")
q.steer("Start at 7 PM instead.")
print("見るだけ:", q.pending_input)
print("取り出し:", q.take_pending_input())
print("取り出し後:", q.pending_input)
for i in range(70):
    q.add_input("x")
```

```
見るだけ: ['Include Room 2.', 'Start at 7 PM instead.']
取り出し: ['Include Room 2.', 'Start at 7 PM instead.']
取り出し後: []
64 件で Live input is limited to 64 pending messages and 64 KiB of UTF-8 text.
```

`pending_input` は何度見ても減らず、`take_pending_input()` は取り出して空にします。別のワーカーへメッセージを引き継ぐときに使うものです。上限は 64 件または 64 KiB で、超えると `UserError` になります。

気をつけたいのは、このキューがプロセスのメモリ上にあって、`RunState`（ランの途中経過を保存するオブジェクト）には入らないことです。ドキュメントは、プロセスが再起動しうるなら、キューに入れる前にユーザーのメッセージをアプリ側で保存し、どれがエージェントに届いたかも記録するよう書いています。ランが止まったら、最終回答が出ていても `pending_input` を見ます。最後のターンで答えが出て、追加依頼が取り残されることがあるからです。承認待ちで止まっているランに `add_input` しても、承認にはなりません。

## 24 時間の推論期限を、チェックポイントから延長して続ける

ベータの persistent reasoning は、何度も試行が要る作業向けです。ドキュメントの例は API クライアントの移行で、テストを回し、失敗を読み、直す、を繰り返させます。

設定は `reasoning.experimental.persistent.deadline` に `"24h"` を入れます。対応する値はこれだけです。`reasoning.effort` は未設定のままにします。リリースノートによれば `truncation` も未設定です。対象は最上位の Responses エージェントで、`openai` Python クライアントは `ResponseReasoningDeadline` を含む版（例として 3.67.0）が要ります。

期限が来ると、ランは例外ではなくチェックポイントを返します。続きの流れはこうです。

```mermaid
flowchart TD
    A["Runner.run"] --> B{"checkpoint_reason は<br/>reasoning_deadline_exceeded か"}
    B -->|"いいえ"| C["結果を確認して回答を出す"]
    B -->|"はい"| D["result.to_state を保存"]
    D --> E{"has_remaining_turns か"}
    E -->|"いいえ"| F["人が確認する"]
    E -->|"はい"| G["persistent_reasoning_update を add_input"]
    G --> H["Runner.run に state を渡す"]
    H --> B
```

ドキュメントの例では、`result.to_state().to_string()` を保存し、別のプロセスが同じエージェント定義（指示文、ツール、deadline も同じもの）で `RunState.from_string()` して続けています。セッションや `previous_response_id` だけではターン数を復元できないので、状態ごとサーバー側に置くよう書かれています。

延長しても、使えるターン数は増えません。元の `max_turns` がそのまま引き継がれるので、期限が最後のターンで切れたら、延長せずに人が確認します。延長が本当に通ったかは、`raw_responses` の `reasoning_deadline` が `reason="updated"` で、deadline の値が変わっているかで確かめるそうです。延長のリクエストがタイムアウトして結果が見えないときは、延長が効いたのかどうかがわかりません。そこで 2 回目を送ると二重に延長しかねないので、前のリクエストの結末がわかるまで待つ、というのがドキュメントの指示です。24 時間動き続けるので費用も増えうる、とも公式が注意しています。

この再開の流れは、私は動かしていません。ここまでは公式の文書とリリースノートに書かれていることです。

0.30.0 のリリースノートには、チェックポイントを共有するなら読む側のワーカーを先に上げる、という注意もあります。`RunState` のスキーマ 1.29 は、0.29.0 のワーカーでは読めません。

## 0.29.0 の A2A サーバー側

0.29.0 では `openai-agents[a2a]` を入れて `A2AExecutor` を使うと、エージェントを A2A のサーバーとして公開できます。`Runner.run()` を呼び、進捗と完成した成果物を、A2A の公式 `DefaultRequestHandler` 経由で流します。モデルのトークンはストリームされません。

リリースノートは、呼び出し元の認証、タスクごとのリクエストの直列化、承認状態の非公開での保存、ツールの副作用を確かめてからのリトライを、アプリ側の仕事として挙げています。同じ版の非ストリーミングの協調キャンセルについては、キャンセルがクリーンアップの完了前に呼び出し元へ届きうる、と書かれています。Go などで書いた呼び出し側がタスクを取り消すとき、返事が返った時点では後片付けが終わっていない可能性がある、ということです。詳しい挙動の説明は見つからず、動かしてもいません。取り消したあとに副作用を確かめる手順は、自前で用意しておいたほうがよさそうです。

## Hermes Agent の cron と fan-out

Hermes Agent の v1.0.8 と v1.1.1 は、どちらも詳しいノートを次の版に回しています。書かれているのは次の内容です。

- [v1.0.8](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8): 定期ジョブが開始時刻のずらしを選べる。webhook が別々のイベントを 1 回の実行にまとめてキューできる。shell hook がアイドル中のセッションを起こせる
- [v1.1.1](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.1): 大きなサブエージェントの fan-out が、費用の上限つきの rolling window に並ぶ

ずらしの幅やキューの設定名、rolling window の大きさ、費用上限の単位は、ノートからはわかりません。ただ、v1.1.0 の `hermes cron create --help` には、対応しそうなオプションがありました。

```
--jitter-seconds JITTER_SECONDS
    Start each cron slot a fixed 0..N seconds late (max 3600), so jobs
    sharing a schedule don't all fire at once. Never early; one-shots and
    manual runs are exact.
```

同じスケジュールのジョブが一斉に動かないよう、0 から N 秒（最大 3600）の固定の遅れを付けるものです。v1.0.8 の「開始時刻のずらし」と同じ機能かどうかは、ノートにオプション名が出てこないので確認できていません。fan-out の費用上限は、v1.1.0 の設定の既定値に同時実行数の `max_concurrent_children` はあるものの、rolling window や費用上限に当たるものは見つかりませんでした。v1.2.0 のノートを待つことになりそうです。

## 出典

- [OpenAI Agents SDK v0.29.0 リリースノート](https://github.com/openai/openai-agents-python/releases/tag/v0.29.0)
- [OpenAI Agents SDK v0.30.0 リリースノート](https://github.com/openai/openai-agents-python/releases/tag/v0.30.0)
- [Running agents（OpenAI Agents SDK ドキュメント）](https://openai.github.io/openai-agents-python/running_agents/)
- [Hermes Agent v1.0.8](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.8)
- [Hermes Agent v1.1.1](https://github.com/NousResearch/hermes-agent/releases/tag/v1.1.1)
