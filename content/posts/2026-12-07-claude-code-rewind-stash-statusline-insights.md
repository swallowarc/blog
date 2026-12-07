---
title: "Claude Code の /rewind で戻るもの・戻らないもの、Ctrl+S、statusline、/insights"
date: 2026-12-07T09:47:48+09:00
slug: "2026-12-07-claude-code-rewind-stash-statusline-insights"
categories: ["tips"]
tags: ["Claude Code"]
---
Claude に `sed -i` でファイルを書き換えさせたあと、Esc を 2 回押して巻き戻しても、そのファイルは元に戻りません。`/rewind` が戻すのは、Claude が編集ツールで触ったファイルが中心で、それ以外には戻らないものがいくつもあります。公式ドキュメントを読み直して、この範囲を整理しました。あわせて、同じドキュメントにあった Ctrl+S、statusline、`/insights` も書きます。

## 巻き戻し：Esc 2 回と /rewind

入力欄が空の状態で Esc を 2 回押すか、`/rewind` を実行するとメニューが開きます。`/undo` と `/checkpoint` は同じコマンドの別名です。vim モードでは NORMAL モードから Esc を 2 回押します。入力欄に文字があるときの Esc 2 回は、メニューを開かずに下書きを消します。消えた下書きは入力履歴に残るので、↑ で呼び戻せます。

### チェックポイントの仕組み

プロンプトを送ってターンが始まるたびに、チェックポイントが自動で作られます。[Checkpointing のドキュメント](https://code.claude.com/docs/en/checkpointing)によると、ファイルのスナップショットはセッションごとに直近 100 個分が保持され、チェックポイントは会話と一緒に保存されます。`/resume` で再開したあとでも巻き戻せます。

スナップショットは、セッションが最後に保存されてから既定で約 30 日で消えます。消えたあとに戻そうとすると `No files were restored` で失敗します。期間は `cleanupPeriodDays` で延ばせます。

### メニューの選択肢

自分が送ったプロンプトの一覧から戻したい地点を選ぶと、次の選択肢が出ます。

| 選択肢 | 動作 |
|---|---|
| Restore code and conversation | 会話とコードの両方を戻す |
| Restore conversation | 会話だけ戻し、コードは今のまま |
| Restore code | コードだけ戻し、会話は今のまま |
| Summarize from here | 選んだ地点から後ろの会話を要約して圧縮する |
| Summarize up to here | 選んだ地点より前の会話を要約して圧縮する。後ろの会話はそのまま |
| Never mind | 何もせず一覧に戻る |

コードを戻す 2 つは、選んだ地点にファイル変更の記録があるときだけ表示されます。会話を戻したときと Summarize from here を選んだときは、選んだ地点のプロンプトが入力欄に戻るので、直して送り直せます。

Summarize 系は、矢印キーで選んで「add context (optional)」の欄に要約で重視してほしいことを書けます。番号キーで選ぶと指示なしで即座に要約されます。ディスク上のファイルは変わりません。公式は、長引いたデバッグの途中から後ろだけを要約して、最初の指示は残す使い方を挙げています。

### 戻るもの、戻らないもの

[Limitations の節](https://code.claude.com/docs/en/checkpointing#limitations)の記述を表にしました。

| 対象 | 戻るか |
|---|---|
| Edit や Write などの編集ツールで Claude が変更したファイル | 戻る |
| 編集ツールで一度触ったファイルに、その後 Bash で加えた変更 | 戻る |
| Bash だけで変更したファイル（`sed -i`、コマンドが生成したファイルなど） | 戻らない |
| サブエージェントによる編集 | 原則戻らない。例外はフォアグラウンドで動く fork 型のスキル。会話の中で Claude がすでに編集していたファイルは戻る |
| シンボリックリンクやハードリンクのファイル | 戻らない。スキップされ、`Restored the code, but skipped N files` と警告が出る |
| 自分の手作業や別セッションによる変更 | 追跡されない |

シンボリックリンクとハードリンクの例として、公式は dotfiles 管理ツールが置く設定ファイルと、pnpm がハードリンクで置くファイルを挙げています。どのパスが飛ばされるかは、戻す前に `/debug` を実行しておくと、`~/.claude/debug/` 以下のログに出ます。

追跡されない自分や別セッションの変更には、落とし穴があります。Claude が編集したファイルを、チェックポイントより後に自分や別のセッションが書き換えていた場合、コードを戻すとその書き換えも消えます。巻き戻す前に commit するか、ファイルをコピーしておいてください。

公式は、チェックポイントは Git などのバージョン管理の代わりにならない、とだけ書いています。私は、git の操作が Bash 経由なので、上の表から commit や checkout も巻き戻しの対象外になると読みました。これは公式に明記がなく、推論です。

予約メッセージにも注意が要ります。Claude の作業中に送った予約メッセージにはチェックポイントがなく、メニューに `No code restore` と出ます。その後の編集を戻したいときは、そのターンを始めたプロンプトを選びます。予約メッセージが届く前の編集も含めて、ターン全体が戻ります。

### 巻き戻したあとの挙動

- 巻き戻した直後に Claude を終了すると、消したはずの会話が復活することがあります。巻き戻した状態の会話は、次にプロンプトを送ったときに一緒に保存されるためです。終了前に何か 1 通送れば防げます。ファイルは巻き戻した状態のままです。
- 同じプロセス内で `/clear` していた場合、メニューの一番上に `/resume (previous session)` が出て、`/clear` 前の会話に戻れます。
- 元の会話を残したまま別の方針を試したいなら、巻き戻しではなく `/branch` です。

## 書きかけのプロンプトを退ける：Ctrl+S

長いプロンプトを書いている途中で、先に短い質問を挟みたいときは Ctrl+S を押します。入力欄に文字があると、内容が退避されて入力欄が空になります。空のままもう一度押すと復元されます。テキストに加えて、カーソル位置、貼り付けた内容、入力モードも戻り、`!` のシェルコマンドを退避した場合はシェルモードで戻ります。[Interactive mode のショートカット表](https://code.claude.com/docs/en/interactive-mode)にある仕様です。

割り当ては `/keybindings` で開く `~/.claude/keybindings.json` の `chat:stash` で変えられます。[キーバインドのドキュメント](https://code.claude.com/docs/en/keybindings)によると、`claude agents` で開く agent view の中では Ctrl+S がセッションのグルーピング切り替えになり、stash は働きません。

## 状態を見える化する：statusline

画面の下に、自分で作った情報バーを出せます。設定したスクリプトがセッション情報の JSON を標準入力で受け取り、標準出力に書いた内容がそのまま表示されます。ローカルで動くだけなので、API トークンは消費しません。

手早いのは、`/statusline` に自然な言葉で頼む方法です。[公式の例](https://code.claude.com/docs/en/statusline)は次のとおりです。

```text
/statusline show model name and context percentage with a progress bar
```

スクリプトが `~/.claude/` に生成され、設定も更新されます。手動なら `~/.claude/settings.json` に書きます。

```json
{
  "statusLine": {
    "type": "command",
    "command": "~/.claude/statusline.sh"
  }
}
```

任意で `padding`（余白）と `refreshInterval`（N 秒ごとに再描画。最小 1）を指定できます。未指定なら、新しい応答が届いたときや `/compact` が完了したときなど、イベントのときだけ更新されます。

effort、コンテキスト使用率、5 時間枠の使用率を出すスクリプトを書きました。`effort` は対応モデルのときだけ、`rate_limits` は Pro/Max/Ultra 契約で最初の API 応答のあとだけ JSON に入ります。`context_window.used_percentage` も序盤は null のことがあります。jq の `// 0` と `// empty` で、これらに備えます。

```bash
#!/bin/bash
input=$(cat)

model=$(echo "$input" | jq -r '.model.display_name // "?"')
effort=$(echo "$input" | jq -r '.effort.level // empty')
ctx=$(echo "$input" | jq -r '.context_window.used_percentage // 0' | cut -d. -f1)
five=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty' | cut -d. -f1)

# 10 マスのバー
filled=$((ctx / 10))
[ "$filled" -gt 10 ] && filled=10
bar=$(printf '%*s' "$filled" '' | tr ' ' '#')$(printf '%*s' "$((10 - filled))" '' | tr ' ' '-')

line="[$model"
[ -n "$effort" ] && line="$line/$effort"
line="$line] ctx [$bar] ${ctx}%"
[ -n "$five" ] && line="$line | 5h ${five}%"
echo "$line"
```

公式の Tips にあるとおり、ダミーの JSON をパイプで渡せば単体で試せます。jq 1.7 で 4 パターンを流しました。

```sh
echo '{"model":{"display_name":"Opus"},"effort":{"level":"high"},"context_window":{"used_percentage":42.7},"rate_limits":{"five_hour":{"used_percentage":18.3}}}' | ./statusline.sh
echo '{"model":{"display_name":"Opus"},"context_window":{"used_percentage":null}}' | ./statusline.sh
echo '{"model":{"display_name":"Sonnet"},"effort":{"level":"medium"},"context_window":{"used_percentage":8}}' | ./statusline.sh
echo '{"model":{"display_name":"Opus"},"context_window":{"used_percentage":104}}' | ./statusline.sh
```

```
[Opus/high] ctx [####------] 42% | 5h 18%
[Opus] ctx [----------] 0%
[Sonnet/medium] ctx [----------] 8%
[Opus] ctx [##########] 104%
```

Claude Code に組み込んだ状態での表示は確かめていません。公式によると、スクリプトの出力が表示されるのは終了コード 0 で終わったときだけで、非ゼロで終わるか何も出力しないと statusline は空欄になります。

`used_percentage` の基準は v2.1.336 で変わりました。ローカルのセッションでは、v2.1.336 以降は auto-compact ウィンドウに対する `total_input_tokens` の割合（auto-compact がオフなら `context_window_size` に対する割合）で、それより前は `context_window_size` に対する割合です。モデルの全ウィンドウに対する割合がほしければ、公式の案内どおり `total_input_tokens * 100 / context_window_size` を自分で計算します。

## 使い方を振り返る：/insights

`/insights` は、最近のセッションを分析して HTML のレポートを作ります。[Costs のドキュメント](https://code.claude.com/docs/en/costs#analyze-your-usage-patterns)によると、どのプロジェクトで何をしているか、つまずいている点（依頼が誤解された、バグのあるコードができた、など）、試すとよい機能がわかります。

- 1 回の実行で、まだ分析していないセッションを最大 200 件まで分析します。ごく短いセッションは対象外で、除外があるとレポートの見出しに `200 sessions (412 total)` のように件数が出ます
- レポートは `~/.claude/usage-data/report.html` に保存され、実行ごとに日時付きのコピーも残ります。保存期間はセッションデータと同じ `cleanupPeriodDays`（既定 30 日）です
- 分析にもトークンを使い、プランの使用量や API 料金に計上されます
- 対象はそのマシン上のセッションだけです。他の端末や claude.ai は含まれず、クラウドセッションでは使えません

使い込んだマシンで初めて実行すると、最大 200 件ぶんの分析が走ります。

---

本記事の情報は 2026 年 12 月時点の公式ドキュメントに基づいています。キー操作はターミナルやバージョンによって動作が異なる場合があります。

## 出典

- [Interactive mode](https://code.claude.com/docs/en/interactive-mode)
- [Checkpointing](https://code.claude.com/docs/en/checkpointing)
- [Customize your status line](https://code.claude.com/docs/en/statusline)
- [Manage costs effectively](https://code.claude.com/docs/en/costs)
- [Commands](https://code.claude.com/docs/en/commands)
- [Customize keyboard shortcuts](https://code.claude.com/docs/en/keybindings)
