---
title: "Claude Code 2.1.349〜2.1.353 の変更：claude -p・サブエージェント・権限設定"
date: 2026-12-19T09:33:26+09:00
slug: "2026-12-19-claude-code-2-1-349-353-headless-changes"
categories: ["まとめ"]
tags: ["Claude Code", "MCP"]
---
この一週間で Claude Code は 2.1.347 から 2.1.353 まで出ました。大半はバグ修正ですが、`claude -p` をスクリプトや cron から呼んでいる人、サブエージェントを並べている人、権限設定を書いている人は、2.1.349 と 2.1.353 の数行を読んでおいたほうがいいです。リリースノートと公式ドキュメントを読んで整理しました。新しい挙動を自分で動かして確かめてはいないので、以下は公式の記述に基づく話です。

## MCP のイベント購読は、cron や `claude -p` では使えない

2.1.349 で、MCP サーバーのイベントを購読できるようになりました（Pro / Max / Ultra の opt-in beta）。ビルド完了のような通知をサーバーが出し、Claude がそれを受けて動き出す機能なので、ポーリングの置き換えに使えそうに見えます。

ただ、[MCP のドキュメント](https://code.claude.com/docs/en/mcp)に書かれた条件は、無人運用を想定していません。

- `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS=1 claude` で起動する（v2.1.345 以降）
- 対象は「ローカルの対話的なターミナルセッション」。claude.ai のログインが必要で、LLM ゲートウェイ経由は不可
- サーバーは MCP プロトコル改訂 2026-07-28 に対応した HTTP か stdio のもの。claude.ai コネクタは未対応
- `bypassPermissions` と `dontAsk` のモードでは購読できない
- Remote Control を有効にして購読すると、購読は最長 30 分で終わる

`claude -p` は対話セッションではないので、cron から起動したジョブがイベントを待つ使い方は、ドキュメントを読む限りできません。

ドキュメントには警告もあります。イベントには他人が書いた文章が入りうるのでプロンプトインジェクションの経路になり、Claude は席を外している間も、そのときの権限でイベントに反応しうる、とのことです。信頼できるサーバーだけを購読するよう書かれています。

## `claude -p --output-format json` に `earlier_results` が増えた

2.1.353 のリリースノートは、`claude -p --output-format json` に `earlier_results` を追加したと書いています。説明は「バックグラウンド作業が次のターンを始めたときの、それ以前のターンの回答」の一行だけで、headless のドキュメントにはこのフィールドの記述がまだ見つかりませんでした。

バックグラウンドのコマンドやサブエージェントが終わると、Claude Code は次のターンを自動で始めます。そのとき JSON の `result` には最後のターンの回答しか入らず、それ以前のターンの回答は出力に残らなかったのだと思います。この点は私の推測です。もしそうなら、`jq -r '.result'` だけで結果を取っているスクリプトは、最終ターンが「完了しました」程度の短い文だった場合に、本体の報告を取りこぼしていたことになります。`earlier_results` が配列なのか文字列なのかは、リリースノートからはわかりません。使うなら実際の出力を一度保存して、形を見てからにしてください。

同じリリースには、関連する修正が二つあります。

- `--json-schema` を付けたとき、バックグラウンド作業や別セッションのメッセージで後続のターンが始まると `structured_output` が欠けることがあった。これが直った
- 返信の途中でフォールバックモデルに切り替わると、`claude -p` と SDK が空の結果を返すことがあった。これも直った

ドキュメントには「有効な構造化出力なしで終わった場合、`structured_output` フィールドは無い。使う前に存在を確認すること」とあります。修正後もこの確認は要ります。

## sleep のバックグラウンド化と、サブエージェント上限の引き上げ

2.1.349 の変更です。

- サブエージェントの同時実行数の既定が 20 から 64 になった（メモリ 4 GB 以下なら 32）。変えるときは `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`
- 長い `sleep` を含むコマンドは、ブロックされずに実行される。タイムアウトか、メッセージを送った時点でバックグラウンドへ移る
- バックグラウンドへ移ったコマンドについて、`PostToolUse` フックにはコマンドの出力がほとんど、または全く渡らない。避けるには `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` だが、バックグラウンドタスクが全部止まる

[サブエージェントのドキュメント](https://code.claude.com/docs/en/sub-agents)には、まだ「既定は少なくとも 20」と書いてあります。更新が追いついていないだけだと思われます。

同時実行数が増えると、メモリと API のレート制限への負荷も増えます。並列数を抑えたい運用なら、上限を明示的に小さく設定しておくと、既定値が変わっても影響を受けません。

`PostToolUse` フックでコマンド出力を読んで何かしている場合は、`sleep` を含むコマンドで出力が空になる可能性があります。`sleep` で待ち合わせをしている手順にも関係があります。2.1.353 の修正に、短い `sleep` や Playwright の `browser_wait_for` の後ろに置いたツール呼び出しが、待機が終わる前に動いて古いページやファイルを見ることがあった、というものがあるからです。

ドキュメントによれば、`--bare` 付きの `-p` ではバックグラウンドタスクが無効で、タイムアウトしたコマンドは止まります。`sleep` の新しい挙動は bare でない場合の話だと思われますが、`-p` での実際の動きは未確認です。

## auto mode が deny ルールを読むようになった

2.1.353 では、auto mode が `permissions.deny`、`autoMode.soft_deny`、`autoMode.hard_deny` の内容を Claude に見せるようになりました（全プロバイダ）。リリースノートの説明は「ブロックされるルールに当たる回数が減る」です。

deny ルールが、実行を止めるだけでなく、モデルが事前に読む情報にもなるわけです。禁止したいコマンドを deny に書いておけば、最初から避ける方向に働くはずです。ここは私の推測です。CLAUDE.md に同じ禁止事項を重ねて書いていたなら、減らせるかもしれません。

もう一つ、同じ 2.1.353 で、ユーザー設定の `disableAllHooks`、`disableSkillShellExecution`、`"skipWebFetchPreflight": false` の優先順位が変わりました。

| 設定の置き場所 | これらの設定での扱い |
| --- | --- |
| `settings.local.json` | ユーザー設定より強い |
| ユーザー設定 | プロジェクトの `.claude/settings.json` より強い（今回の変更） |
| プロジェクトの `.claude/settings.json` | 最も弱い |

リポジトリ側の設定で、利用者が無効にしたフックや安全側の設定を元に戻せなくなった、ということです。プロジェクト側でこれらを設定してチームに配っていた場合は、利用者のユーザー設定が勝つので、配った設定が効かない人が出ます。

## MCP 由来のスキルが GA になった

2.1.353 で、MCP サーバー経由のスキルが一般提供になりました。MCP のドキュメントによると、MCP スキルでは `allowed-tools` フィールドと `!` コマンドが使えません。プラグインのスキルでは使えるので、サーバー経由で配るスキルにはツールの事前承認を書けません。

## 出典

- [Claude Code v2.1.349 リリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.349)
- [Claude Code v2.1.353 リリースノート（GitHub API）](https://api.github.com/repos/anthropics/claude-code/releases/tags/v2.1.353)
- [Claude Code ドキュメント: MCP](https://code.claude.com/docs/en/mcp)
- [Claude Code ドキュメント: ヘッドレスモード](https://code.claude.com/docs/en/headless)
- [Claude Code ドキュメント: 環境変数](https://code.claude.com/docs/en/env-vars)
- [Claude Code ドキュメント: サブエージェント](https://code.claude.com/docs/en/sub-agents)
- [MCP events のベータ告知（Claude 公式 changelog）](https://claude.com/changelog/mcp-event-subscriptions-in-claude-code)
