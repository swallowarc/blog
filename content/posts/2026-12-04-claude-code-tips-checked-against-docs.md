---
title: "Claude Code の小技を公式ドキュメントで照らし合わせた（Ctrl+S、effort、agent view、mods）"
date: 2026-12-04T02:25:09+09:00
slug: "2026-12-04-claude-code-tips-checked-against-docs"
categories: ["tips"]
tags: ["Claude Code"]
---
Claude Code の小技として挙がっていた「Ctrl+S でプロンプトを退避」「Ctrl+G で外部エディタ」「Shift+↑↓ で effort 調整」「← でセッション一覧」「list-agent」「mods で外観を変更」を、公式ドキュメントと一つずつ照らし合わせました。大半は合っていましたが、effort の操作は私が読んだ範囲では見つからず、list-agent は名前が違い、← の挙動は思っていたより狭いものでした。

## Ctrl+S でプロンプトを退避する

入力欄に文字があるときに Ctrl+S を押すと、内容を退避して入力欄を空にします。空の入力欄でもう一度押すと戻ります。[インタラクティブモードのリファレンス](https://code.claude.com/docs/en/interactive-mode)によると、戻るのはテキストに加えて、カーソル位置、貼り付けた内容、入力モードです。`!` で始めたシェルコマンドは、シェルモードのまま戻ります。長い指示を書いている途中で、先に別のことを聞きたくなったときに使えます。

同じ Ctrl+S が、画面によって別の意味になります。agent view の中ではディレクトリ別のグルーピング切り替え、fullscreen の Ctrl+R 履歴検索の中では検索範囲（session、project、everywhere）の切り替えです（[keybindings](https://code.claude.com/docs/en/keybindings)）。効かないときは、いまどの画面にいるかを見るのが早いです。

## Ctrl+G で外部エディタを開く

Ctrl+G（readline 由来の Ctrl+X Ctrl+E でも同じ）で、入力中のプロンプトを既定のエディタで開けます。`/config` の「Show last response in external editor」をオンにすると、Claude の直前の返答が `#` コメントとしてプロンプトの上に付き、保存時に取り除かれます。返答を見ながら返事を書きたいときに向いています。

エディタを開かずに vim 風に打つなら、`/config` の Editor mode を vim にします。`vimInsertModeRemaps` で `jj` のような 2 文字を Esc に割り当てることもできます。割り当て先に指定できるのは Esc だけです。

## effort は Shift+↑↓ ではなく ←→

Shift+↑↓ で effort を変える操作は、読んだドキュメントに載っていませんでした。Shift+↑ は keybindings に、fullscreen でテキスト選択を 1 行上に広げる `selection:extendUp` として出てくるだけです。

公式に載っている操作は次の二つです（[Model configuration](https://code.claude.com/docs/en/model-config)、[keybindings](https://code.claude.com/docs/en/keybindings)）。

- `/effort` を引数なしで実行するとスライダーが開き、← → でレベルを動かせます（v2.1.284 以降）。Tab は ultracode のオン・オフです
- `/model` のピッカーでも、← → で effort を調整できます

どちらも Enter で既定として保存、`s` でそのセッションだけに適用です。`/effort high` のようにレベル名を直接書く方法もあります。

## セッションを見る・指示する

`/list-agents`、`claude agents`、← は、それぞれ別のものです。

| 操作 | 何が起きるか |
| --- | --- |
| `/list-agents`（別名 `/peers`） | Claude が連絡できる相手を一覧する。サブエージェント、チームメイト、同じマシン上の他のローカルセッション |
| `claude agents` | バックグラウンドセッションを状態別に並べる全画面の画面（agent view） |
| 空の入力欄で ← | いまのセッションをバックグラウンドにして agent view に移る |

「list-agent」の公式名は `/list-agents` です（[Message your other Claude Code sessions](https://code.claude.com/docs/en/cross-session-messaging)）。

agent view への出入りは次のとおりです（[Agent view](https://code.claude.com/docs/en/agent-view)）。

```mermaid
flowchart LR
    A["通常のセッション"] -->|"空の入力欄で ←"| B["agent view"]
    B -->|"Enter か →"| C["セッションに入る"]
    C -->|"空の入力欄で ←"| B
    B -->|"Space"| D["peek して返信"]
```

「← で稼働中のセッションの一覧が出る」というのは、バックグラウンドのセッションに限った話です。別のターミナルで普通に開いているセッションは、バックグラウンドにするまで一覧に出ません。

agent view の下の入力欄に打ったプロンプトは、毎回新しいセッションを起動します。既存のセッションに指示したいときは、行を選んで Space で peek を開き、そこで返信します。`!` で始めると Bash コマンドを送れます。`claude agents --json` なら、スクリプトから状態を読めます。agent view は research preview で、キーや画面が変わる可能性があると書かれています。

別のセッションへの指示は、プロンプトで `@` に続けてセッション名の頭文字を打つと、候補から選べます（v2.1.232 以降）。セッション名は `--name` か `/rename` で付けます。受け取った側では、そのメッセージは権限プロンプトへの承認にならず、中に書かれた `/compact` のようなコマンドも実行されません。

## mods で外観を変える

mods はプラグインとして入る JavaScript / TypeScript のイベントハンドラで、v2.1.287 以降のターミナルでは既定で有効です。[Mods overview](https://code.claude.com/docs/en/plugins/mods/overview)によると、`ui.render` フックで、メッセージ、ツール呼び出しの行、スピナーなど、Claude Code 自身が描く部分を差し替えられます。トランスクリプトの横のペインや、プロンプト上のバンドも描けます。変えられないのは権限プロンプトの表示です。

```sh
claude plugin install 名前@マーケットプレイス名
```

Anthropic が [claude-code-playground](https://github.com/anthropics/claude-code-playground/tree/main/claude-code/mods) にサンプルを置いています。クローンして `--plugin-dir` で渡すと、そのセッションだけ読み込めます。コンテキストの予報を出す `token-weather`、危険なシェルコマンドを止める `blast-radius`、直前のファイル編集をコマ送りする `replay-theater` の三つです。

mod は自分の権限で動くコードで、ファイル、環境変数、API キー、セッション内の全プロンプトに触れます。入れる前にプラグインのディレクトリへ `claude plugin validate` を実行すると、出力の `hooks:` と `calls:` の行に、扱うイベントと呼び出す内容が出ます。外観だけの mod の `calls:` にネットワークが並んでいたら、入れないほうがいいです。

## 下書きと送信まわりの小技

[インタラクティブモードのリファレンス](https://code.claude.com/docs/en/interactive-mode)から、すぐ使えるものを四つ挙げます。

- Esc を 2 回押すと、入力欄に文字があれば下書きを消し（履歴に残ります）、空なら rewind メニューが開きます。
- Ctrl+C で消した下書きは、空の入力欄で ↑ を押すと戻ります（v2.1.288 以降）。
- Claude の作業中に打ったメッセージはキューに入り、Ctrl+Enter か Ctrl+X Ctrl+S でキューごと今すぐ送れます。
- Alt+P でモデル、Alt+O で fast mode を、プロンプトを消さずに切り替えられます（macOS は Option）。

どのキーも `/keybindings` で作られる `~/.claude/keybindings.json` で再割り当てできます。

## 出典

- [Interactive mode](https://code.claude.com/docs/en/interactive-mode)
- [Customize keyboard shortcuts](https://code.claude.com/docs/en/keybindings)
- [Model configuration](https://code.claude.com/docs/en/model-config)
- [Agent view](https://code.claude.com/docs/en/agent-view)
- [Message your other Claude Code sessions](https://code.claude.com/docs/en/cross-session-messaging)
- [Mods overview](https://code.claude.com/docs/en/plugins/mods/overview)
- [claude-code-playground の mods サンプル](https://github.com/anthropics/claude-code-playground/tree/main/claude-code/mods)
