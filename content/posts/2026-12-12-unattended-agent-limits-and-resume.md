---
title: "max_turns が無制限になった Agents SDK と、再開・承認の挙動が変わった Hermes・Claude Code"
date: 2026-12-12T09:32:19+09:00
slug: "2026-12-12-unattended-agent-limits-and-resume"
categories: ["まとめ"]
tags: ["OpenAI Agents SDK", "Hermes Agent", "Claude Code"]
---
OpenAI Agents SDK を alpha.5 から alpha.6 に上げると、ツールや handoff がループしたときに、エージェントが自分では止まらなくなる可能性があります。[alpha.6 のリリースノート](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.6)が、Upgrading の最初に破壊的変更として書いている点です。同じ週に Hermes Agent と Claude Code でも、無人で動かす場合の「再開」と「承認」に関わる変更が出ていたので、あわせて書きます。

## Agents SDK: max_turns の既定が 10 から無制限へ

alpha.5 は 1 回の run あたりモデル呼び出し 10 回が既定の上限でした。alpha.6 では `max_turns=None`、つまり上限なしです。ノートには、ツールや handoff のループが動き続けてコストが増えうると書かれています。旧来の Classic は 10 回のままなので、v1 だけ既定が変わっています。

移行は、`run()` や `stream()` の呼び出しに `max_turns=10` を足すだけです。ノートは、信頼できないプロンプトを受けるなら有限の値を置くよう勧めています。数え方も書かれていて、モデル呼び出し 1 回が 1 カウントで、そこで何個のツールを要求しても 1 です。handoff をまたいで上限は共有されます。超えると 11 回目の前に `MaxTurnsExceeded`(コード `max_turns_exceeded`)が出ます。ノートは、再試行の前にすでに実行されたツールを確認するよう求めています。上限で止まった時点で、副作用のあるツールは実行済みかもしれないからです。

## Hermes Agent v1.0.0: サブエージェントを自動で再開できるが、ステップ上限はなくなった

[v1.0.0 のリリースノート](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0)には、サブエージェントについて次の 2 点があります。

- gateway の再起動、クラッシュ、利用上限で止まったバックグラウンドのサブエージェントを、元の会話と worktree のまま `delegate_task(action="continue")` で続きから動かせる。`delegation.auto_resume: true`(オプトイン)にすると gateway が自動で再開し、親は本当の答えが出るまで何も聞かされない
- サブエージェントのステップ上限(これまで 250)がなくなった。上限が欲しければ `delegation.max_iterations` を設定する

この 2 つは組み合わせると気になります。リリースノートには再開回数の上限が書かれていません。上限のないサブエージェントが同じところで落ち続けた場合に、再開が繰り返されるのかどうかは、私は確かめていません。無人で `auto_resume` を有効にするなら、先に `delegation.max_iterations` を決めておくほうが安全だと思います。

## Claude Code v2.1.345: 止まった workflow を再開でき、auto mode の承認は狭くなった

[v2.1.345 のリリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.345)では、失敗したか自分で止めた workflow を、`/workflows` の画面で `p` を押して再開できるようになりました。終わっていたエージェントは再実行されません。途中だったエージェントがどこまで巻き戻るかは書かれていないので、push のような副作用がある workflow で初めて使うときは、再開後の挙動を見ながら進めたほうがよさそうです。

同じ版で、auto mode の承認も狭くなっています。

- skill・command・agent に付いた hook による承認は、auto mode では無視される。設定ファイルとプラグインの hook は引き続き承認できる
- sandbox 内の Bash も他のコマンドと同じ検査を受ける。`sandbox.autoAllowBashIfSandboxed` では承認されなくなり、`Bash` 全体への ask ルールもそのまま効く

skill に承認用の hook を同梱している場合や、sandbox の中なら自動承認という前提で組んでいる場合は、承認待ちが増えるはずです。無人で動かしているジョブでは、承認待ちはそのまま停止になります。`.claude/settings.json` に `autoAllowBashIfSandboxed` があるかどうかと、使っている skill に hook が入っているかどうかを先に調べておくと、あとで原因を探さずに済みます。

## 変更を前後で並べる

| 対象 | 変更前 | 変更後 |
|---|---|---|
| Agents SDK の `max_turns` | 10 回 | なし(`None`) |
| Hermes のサブエージェントのステップ数 | 250 | なし(`delegation.max_iterations` で設定) |
| Hermes の停止したサブエージェント | (v1.0.0 で追加) | `continue` で手動、`delegation.auto_resume: true` で自動(既定は無効) |
| Claude Code の停止した workflow | (v2.1.345 で追加) | `/workflows` で `p` を押して再開 |
| auto mode での skill・command・agent の hook 承認 | 通っていた | 無視される |
| auto mode での sandbox 内 Bash | `autoAllowBashIfSandboxed` で承認 | 他のコマンドと同じ検査 |

ここまでの内容は、リリースノートの読み込みに基づいています。どれも動かしての検証はしていません。Agents SDK は alpha 版で wheel を直接インストールする配布なので、今回は手を出していません。

## 出典

- [OpenAI Agents SDK v1.0.0-alpha.6 リリースノート](https://github.com/openai/openai-agents-python/releases/tag/v1.0.0-alpha.6)
- [Hermes Agent v1.0.0 リリースノート](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.0)
- [Claude Code v2.1.345 リリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.345)
