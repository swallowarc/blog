---
title: "エージェントの記憶は生ログを SQLite で検索する形から始めてみる"
date: 2026-12-07T07:33:33+09:00
slug: "2026-12-07-agent-memory-raw-logs-sqlite-fts5"
categories: ["トレンド"]
tags: ["Claude Code", "SQLite FTS5"]
---
エージェントに記憶を持たせるとき、会話から要点を抜き出して保存するのと、会話の記録をそのまま残して必要なときに検索させるのと、どちらがいいのか。この数日、Hacker News でこの話が盛り上がっています。きっかけは、エージェントの評価サービスを作っている Hatchery のブログ [The bitter lesson for agent memory](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory) です。主張は、生のイベントログをそのまま残し、エージェントに SQL と全文検索で引かせるほうが、作り込んだ記憶システムに勝つか並ぶ、というものです。ほぼ同じ時期に Anthropic も [The components of agent memory](https://www.anthropic.com/research/components-of-agent-memory) を出していて、こちらは「何を書き残すか」が中心です。両方を読んで、Claude Code などを毎日使う人が今日できることを考えました。

## Hatchery が比べたもの

著者の Arjun Kumar さんは、記憶の仕組みを三つの働きに分けています。体験から何を書き残すか（エンコード）、書いたものを整理し直すか（統合）、必要なときに引き出すか（検索）です。それぞれについて、決まった処理が自動で走るなら開ループ、エージェント自身がツールを呼んで動かすなら閉ループと呼んでいます。各システムの分類は表のとおりです。

| 方式 | 書き残す | 整理する | 引き出す |
| --- | --- | --- | --- |
| Mem0 | 毎ターン、事実を抽出してベクトル化（開） | なし | 現在の質問に近い上位 k 件を文脈に差し込む（開） |
| Mastra | 日付付きの要約（開） | 要約の再整理（開） | 要約を文脈の先頭に置く（開） |
| Codex | アイドル中のセッションを要約（開） | 要約の索引を作る（開） | 要約を読み、必要なら生の記録も読む（混合） |
| Letta / Claude | シェルやファイル操作でエージェントが書く（閉） | アイドル時間に整理（開） | ピン留めしたファイルと、エージェントによる検索（閉） |
| 生ログ | 何もしない（追記のみ） | なし | エージェントが FTS5 検索と SQL で探す（閉） |

Supermemory も同様の開ループ型で、事実を時間付きのグラフにします。表では省きました。

著者の構成は一番下の行です。過去のセッションを SQLite に入れて、エージェントに `sessions_list`（一覧）、`sessions_search`（FTS5 全文検索）、`sessions_read`（あるセッションの指定範囲をそのまま読む）、`sessions_query`（読み取り専用の SQL）という 4 つのツールを渡しています。

結果のうち、いちばん分かりやすいのはコストの比較です。会話の履歴から好みや過去の発言を思い出せるかを測る DolphinBench（600 問、約 50 万トークン）で、生ログ方式は正答率 85.7%、費用 $4.73。Mem0 は 70.7% で $96.21 でした。精度が上で、費用は 20 分の 1 という主張です。ほかの LongMemEval V1（94.6% と 92.2%）、BEAM（最大 10M トークン）でも首位としています。LongMemEval V2 だけは 79.8% で、81.2% の AgentRunbook-C にわずかに負けています。こちらも書き起こしを `grep` で探す検索型です。

もう一つの結果は、整理の効果がモデルの強さで変わることです。Continual Learning Bench の `database_exploration`（SQL を使う 40 エピソード）では、タスクのあとに wiki を作らせる整理の工程を足すと、報酬の平均は Sonnet 5.5 で 0.227、Haiku 5.5 で 0.134 上がりました。ところが Opus 5.5 では 0.011 下がり、GPT-6.1 Terra でも 0.004 下がっています。強いモデルは生ログから必要なことを組み立て直せるので、wiki は弱いモデルの補助輪だった、というのが著者の見方です。

ここまでは著者自身が回した実験で、記事の末尾には、顧客のデータでベンチマークを回すサービスの案内があります。コードは公開されていますが、私は再現していません。

## Anthropic の記事は何を言っているか

Anthropic は、記憶を「将来に必要になるものの予測」だと書いています。ルールをメモに残すのは、そのパターンがまた出てくる、という賭けだからです。

賭けの上手さの例が Pokémon Red です。古い Sonnet 3.7 は、戦闘も道具も NPC も全部ファイルにして 413 ファイルになりました。ゲームの状態はどんどん変わるので記録はすぐ古くなり、整理に手を取られて、バッジは 1 個。Fable 5 は 9 ファイルと `global.md` だけで、バッジは 4 個でした。所持金や現在地のように画面を見れば分かることは書かず、自分で考え出した戦略とルールだけを書いたそうです。

もう一つ、CL-Bench（データベースへの質問に答え、正解を教わって次に活かす課題）では、「失敗だけ記録せよ」という規則を足すと、Opus 5 は記憶による上積みの多くを失いました。記憶が何のためにあるかは伝え、何を書くかは任せたほうがよい、というのが Anthropic の結論です。

Hatchery の主張は、この賭けが外れたときの話になります。Hatchery が示す CL-Bench の例では、スキーマ移行のあと価格の列が `prc`、`prc_usd`、`prc_v2` の 3 つになりました。ノートに正しい列を書いていなかった Sonnet 5.5 は答えを間違え、生ログを検索した Opus 5.5 は 1 回のクエリで正解しています。

Anthropic も、最後に「文字起こし検索を記憶の土台にするのも妥当」と書いています。約 35 万ファイルの社内文書での実験では、wiki だけだと 48%、検索だけだと 53%、wiki を作り込んだうえで検索と併用すると 61% でした。生ログ検索を土台にして、wiki は上に載せるもの、という順序は両社で一致しています。

違うのは、Hatchery が wiki は強いモデルに要らないと言い、Anthropic が wiki の併用で上がったと言っているところです。実験の対象が、前者はエージェントの作業ログ、後者は大量の文書で、同じ条件ではありません。どちらが一般に正しいとは、この 2 本からは言えないと私は思います。なお、両記事の CL-Bench の数字は並べられません。Opus 5.5 の記憶なしの基準が、Anthropic は 0.655、Hatchery は 0.422 で、課題の設定が違うからです。

Hatchery は最後に、記憶を三層で作る設計を提案しています。L0 は毎回読み込む短いメモ（検索ゼロ回）、L1 は生ログへの手がかりを並べた索引（1 回）、L2 は何も捨てない生ログです。L0 と L1 を実装した結果は、まだ出ていません。L0 に当たるのは、Claude Code の auto memory が先頭 200 行 / 25 KB の `MEMORY.md` だけを読み込む仕組みです。Anthropic は、毎回入れる層に間違ったメモが紛れると全セッションに持ち込まれるので、小さく保つ必要があると書いています。

## Hacker News で出ていた運用の話

使っている人のコメントは、手元の運用の話が中心でした。

- 自動記憶を切る人が複数います。理由は「一回きりのタスクに特化した記憶を作る」「記憶を他の指示より優先してしまう」。Claude Code では環境変数 `CLAUDE_CODE_DISABLE_AUTO_MEMORY` を `1` にする設定が紹介されていました
- 複数リポジトリで Codex や Claude など複数のエージェントを使う人は、auto memory を切って全員が共通の git リポジトリにログを書くようにしました。SQL の形にするか迷っています
- 別の人は、全セッション共通の追記専用ジャーナルを `CLAUDE.md` から指しています。作業の前に末尾 30 行を読み、後のセッションが引っかかりそうなことを書いて git commit する運用で、10 週間続いて安定しているそうです
- 自作派は SQLite で足りるとしています。重要なものは文脈に直接入れ、次に重要なものは題名だけ入れ、残りは検索にする構成です。Claude Code でも、SQLite と skill があれば同じことができるはず、という書き込みもありました
- 検索の質については、FTS だけでは足りないという指摘が出ました。Hatchery の例では、注文の依頼文から行きつけの店名を思い出す必要があります。ベクトル検索の併用や、LLM で検索語を増やす方法が挙がった一方、埋め込みモデルがその連想を知っているのか、という反論もあり、結論は出ていません
- 記憶が古くなる問題は、大きなプロジェクトで設計が変わったとき、効かなくなったメモを自動で薄くしたい、という形で出ていました
- 「ログを預けた会社が、そのアクセスを売りつけてくる」という心配から、Claude や Codex のログを自分でバックアップしておくべきだ、という声もありました

## 今日できる最小の形

L2 だけ作って、L0 は今ある `CLAUDE.md` などに任せる、というのが私の考えです。

まず、ログが残っているか確かめます。Claude Code は会話をプロジェクトごとの JSONL ファイルに保存しています。保存先は公式ドキュメントで確認してください。下のスクリプトは、その JSONL を拾う glob パターンを第 1 引数で受け取ります。私が開いたファイルでは、`type` が `user` か `assistant` の行に `message.content` があり、文字列か、ブロックの配列でした。保存期間は調べていないので、頼るならコピーを取ってからのほうが安全です。

次に SQLite へ入れます。下は実際に動かして、取り込みと検索ができたスクリプトです。

```python
import json, glob, sqlite3, os, sys

db = sqlite3.connect('sessions.db')
db.executescript("""
drop table if exists turns;
create table turns(session text, seq int, role text, text text);
""")
for f in glob.glob(os.path.expanduser(sys.argv[1])):
    s = os.path.basename(f)[:8]
    for i, l in enumerate(open(f)):
        try: d = json.loads(l)
        except ValueError: continue
        if d.get('type') not in ('user', 'assistant'): continue
        c = d['message'].get('content')
        if isinstance(c, list):
            c = ' '.join(b.get('text', '') for b in c
                         if isinstance(b, dict) and b.get('type') == 'text')
        if c and c.strip():
            db.execute('insert into turns values(?,?,?,?)', (s, i, d['type'], c))
db.executescript("""
drop table if exists turns_fts;
create virtual table turns_fts using fts5(text, content='turns', content_rowid='rowid');
insert into turns_fts(rowid, text) select rowid, text from turns;
""")
db.commit()
```

検索はこうです。

```sh
sqlite3 sessions.db "select t.session, t.seq, snippet(turns_fts,0,'[',']','…',8) from turns_fts join turns t on t.rowid = turns_fts.rowid where turns_fts match 'docker AND timeout' order by rank limit 3"
```

最初は `turns_fts` だけから `session` 列を取ろうとして、列がないと怒られました。外部コンテンツ型の FTS5 では、本体テーブルと join しないと元の列が引けません。もう一つ、このスクリプトは `text` ブロックしか取り込まないので、コマンドの実行結果などの `tool_use` / `tool_result` は入りません。実行結果を探したいなら、そこも取り込む必要があります。

最後に、エージェントがこの DB を引けるようにします。Hatchery の 4 つのツールを真似るなら、一覧、検索、範囲を指定した読み出し、読み取り専用 SQL です。Claude Code なら、スクリプトと使い方を skill に書けば足りると思います。HN には、記憶の置き場があるとエージェントに知らせておくだけで、何も調べずに結論へ飛ぶのを防げる、というコメントがありました。指示書に検索 DB の存在を 1 行書くのは、ここから私が考えた案で、効くかどうかはまだ試していません。

L0 には、HN にあった追記専用ジャーナルのように、後のセッションが引っかかりそうなことだけを短く書くのがいいと思います。足りないと感じてから、自分で増やせば十分です。

## 出典

- [The bitter lesson for agent memory（Hatchery）](https://hatchery.build/blog/the-bitter-lesson-for-agent-memory)
- [The components of agent memory（Anthropic）](https://www.anthropic.com/research/components-of-agent-memory)
- [Hacker News の議論](https://news.ycombinator.com/item?id=50779419)
- [Claude Code のメモリのドキュメント](https://code.claude.com/docs/en/memory)（Anthropic の記事が参照している。私は本文を開いていない）
