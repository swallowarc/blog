---
title: "/code-review の REVIEW.md と、OpenAI Agents SDK v1 alpha の import の変更"
date: 2026-12-05T09:34:02+09:00
slug: "2026-12-05-code-review-review-md-and-agents-sdk-v1-alpha"
categories: ["まとめ"]
tags: ["Claude Code", "OpenAI Agents SDK"]
---
PR のレビューを Claude Code に任せているなら、REVIEW.md という名前は聞いたことがあると思います。Claude Code v2.1.333 で、手元の `/code-review` もこのファイルを読むようになった、とリリースノートにあります。ただ、公式ドキュメントには逆のことが書いてあります。どちらが本当か気になったので、動かして確かめました。もう 1 つは、OpenAI Agents SDK の v1.0.0 alpha で `Agent` と `Runner` の中身が別物になった件です。こちらは import を書き換える必要があります。

## /code-review は REVIEW.md を読むのか

[v2.1.333 のリリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.333)には、「`/code-review` に REVIEW.md 対応を追加。ローカルのレビューは、リポジトリのデフォルトブランチ直下の REVIEW.md に従う」とあります。一方、[Code Review のカスタマイズ（公式ドキュメント）](https://code.claude.com/docs/en/code-review-customize)は、12 月 5 日に私が開いた時点で「手元の `/code-review` は CLAUDE.md を読み、REVIEW.md は読まない」と書いていました。REVIEW.md はもともと、GitHub の PR を自動レビューするマネージドサービス用のファイルです。ドキュメントが追いついていないだけだと思いますが、確証はありません。

v2.1.335 で、小さなリポジトリを作って試しました。main には Go ファイルと次の REVIEW.md を置きます。feat ブランチではエラーを握りつぶす関数を足してコミットし、`claude -p "/code-review"` を実行しました。

```markdown
# Review rules
- Always begin the review with the exact line: ZEBRA-RULE-APPLIED
- Report at most one nit.
```

試したのは、リモートの無い状態と、bare リポジトリを `origin` にして `git remote set-head origin main` で `origin/HEAD` を引けるようにした状態です。各 1 回ずつなので、傾向を見ただけです。

```mermaid
flowchart TD
    A["/code-review を実行"] --> B{"origin/HEAD は引ける?"}
    B -->|"いいえ"| C["REVIEW.md への言及なし"]
    B -->|"はい"| D["REVIEW.md を読んだと返答に出る"]
```

リモートが無いときは、レビュー範囲を決める `git diff origin/HEAD...HEAD` が失敗し、`main...HEAD` に切り替わっていました。返答に REVIEW.md への言及はありません。`origin/HEAD` を設定すると、「Report at most one nit」に従って nit を 1 件に絞った、という説明が返答に出ました。

もう 1 つ面白かったのは、「冒頭に ZEBRA-RULE-APPLIED と出力せよ」を無視したことです。出力の形式を変える指示なので適用しない、とモデル自身が説明していました。公式ドキュメントにも「REVIEW.md はレビューの形式を変えない」とあります。書いて効くのは、重大度の基準、nit の上限、除外するパス、チーム固有のルールといった、レビューの中身に関わる指示だと思います。

CI で `claude -p` を回しているなら、チェックアウトしたクローンで `origin/HEAD` が引けるかを先に見ておくといいと思います。GitHub Actions 上の挙動は試していません。

余談になりますが、同じリリースでは mod（プラグイン）向け API が大量に増えています。`$.fs` と `$.store` に compare-and-set が入り、`claude_code.plugin_event` として OpenTelemetry コレクタへ記録を送れるようになりました。プラグインを書く人向けの変更です。

## Agents SDK v1 alpha は import で中身が変わる

[v1.0.0-alpha.3](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.3) から、`from openai_agents import Agent, Runner` は Codex ハーネスを選びます。Codex CLI と同じエージェントループが Python プロセスの中で動く形です。従来のループは `openai_agents.classic` に移りました。

```mermaid
flowchart LR
    V0["v0 の from agents import Agent, Runner"] -->|"classic に変える"| CL["openai_agents.classic: 従来の Python ループ"]
    V0 -->|"Codex に移す"| CX["openai_agents: Codex ハーネス"]
    RT["agents.realtime"] -->|"移動"| RT2["openai_agents.realtime"]
```

結果の読み方も違い、Classic は `result.final_output`、Codex は `result.output_text` です。`agents` というエイリアスは無く、パッケージ名は v0 と同じ `openai-agents` のままです。そのため[移行ガイド](https://openai.github.io/openai-agents-python/beta/v1/migration/)は、v1 を別の環境に入れるよう求めています。名前だけで入れると v0 が選ばれうる、ともリリースノートにあります。GitHub のみの prerelease で PyPI には無く、SHA-256 付きの wheel の URL を pip に渡して入れます。

[alpha.4](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.4) の wheel を別の venv に入れて、リリースノートにあるオフラインの確認コマンドを実行しました。API キーは要らず、課金もされません。

```sh
python -I -m openai_agents.codex
```

```
0.172.0
```

`openai_agents.classic` からは `Agent`、`Runner`、`function_tool` が import できました。ルートの `Agent` は `model` が必須で、`instructions_mode` の既定値は `'custom'` です。モデルへのリクエストは送っていないので、エージェントを実際に動かしてはいません。

alpha.3 から alpha.4 への差分で一番効きそうなのは `instructions` です。alpha.3 では基本プロンプトの後ろへ追記されていましたが、alpha.4 では指定すると Codex の基本プロンプトを置き換えます。追記したいときは `instructions_mode="codex"` を付けます。alpha.3 で書いたコードをそのまま上げると、挙動が変わるはずです。alpha.4 では、最終回答の JSON Schema 検証、MCP サーバーの接続、Redis へのチェックポイント保存、OpenTelemetry でのトレースも加わりました。cron で複数のワーカーを動かす構成なら、チェックポイントを別のワーカーで再開できる点が気になります。

移行で気をつけることが 3 つあります。

- 保存済みの会話は自動では移行されない。v0 や Classic の会話は元のストアに残し、Codex の会話は別のストアで始める。
- SQLite のセッション DB を共有するワーカーは、まとめて更新する。
- Classic は v1.x の間、大きなバグとセキュリティ修正に絞った保守で、将来は削除される予定。

私なら、動いている v0 のコードには `openai_agents.classic` への import 変更だけを入れます。Codex への移行は、別の環境でワークフローを 1 本だけ選んで試します。alpha なので、ワーカー全体の切り替えは、`instructions` の挙動と会話の移行方針が固まってからにします。

## 出典

- [Claude Code v2.1.333 リリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.333)
- [Customize Code Review（Claude Code 公式ドキュメント）](https://code.claude.com/docs/en/code-review-customize)
- [OpenAI Agents SDK v1.0.0-alpha.3](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.3)
- [OpenAI Agents SDK v1.0.0-alpha.4](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.4)
- [Migrating from v0（OpenAI Agents SDK v1 alpha）](https://openai.github.io/openai-agents-python/beta/v1/migration/)
