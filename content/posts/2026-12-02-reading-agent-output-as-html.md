---
title: "AI に書かせた設計案や PR 説明を、HTML にして読む"
date: 2026-12-02T12:38:13+09:00
slug: "2026-12-02-reading-agent-output-as-html"
categories: ["tips"]
tags: ["Claude Code", "HTML"]
---
Claude Code チームの Thariq Shihipar さんは、エージェントが書く計画や仕様が長くなるにつれて、自分がそれをちゃんと読まなくなっていたと書いています。100 行を超える Markdown は読めないし、同僚に読ませることもできない、という困り方です。

その対策として、成果物を Markdown ではなく単体の HTML ファイルで出させるようにした、というのがブログ [Using Claude Code: The unreasonable effectiveness of HTML](https://claude.dev/blog/using-claude-code-the-unreasonable-effectiveness-of-html/) です(X の[元投稿](https://x.com/trq212/status/2052809885763747935)は 5 月 8 日、ブログ版は 5 月 20 日)。原文とデモを読み、Go の API 変更に当てはめるとどうなるかまで考えました。

## 原文の主張

HTML なら、表、SVG の図、タブ、フォームやスライダーまで入れられます。Markdown のままだと、モデルは ASCII アートで図を描いたり、色を unicode 文字で表したりします。共有も、HTML をアップロードしてリンクを渡せば済みます。

もう一つ、著者は自分がもう Markdown を手で編集していないと書いています。仕様書として読むだけで、直すときは Claude に頼むので、手で直しやすいという Markdown の利点が効かなくなった、という理屈です。操作結果を「プロンプトとしてコピー」するボタンを付ければ、HTML 上の操作を Claude Code に戻せます。

トークン量が増えることは著者も認めていて、Opus 4.7 の 100 万トークンのコンテキストでは気にならず、読まれる確率が上がるぶん得だと答えています。自分は「HTML 最大主義側」で、Markdown はほぼ使っていないとも書いています。末尾に個人の意見だと明記されているので、チームの方針ではありません。

私が一番大事だと思ったのは結びの段落です。計画を読まなくなっていたので、エージェントの選択に関わり続けるために HTML にした、と書いています。

## デモで何ができるか

[デモ集](https://thariqs.github.io/html-effectiveness/)には単体 HTML が 20 本あります。中身は Acme という架空のプロダクトの例です。そのうち 4 本を取得し、HTML とスクリプトを読みました。ブラウザで操作して試してはいません。

[debounce 検索の実装 3 案](https://thariqs.github.io/html-effectiveness/01-exploration-code-approaches.html)は、コンポーネント内に setTimeout を直書きする案、自作フック、小さな外部ライブラリの 3 つが並んでいます。各案にコード、利点と欠点、バンドルサイズやテストのしやすさがそろい、最後に「案 02 を採用。社内に同じ実装が 3 か所あるから」という推薦が付きます。判断の材料は欠点の欄と、推薦の根拠が実際のコードベースの事実かどうかです。ただしこのページに JavaScript はなく、選んだ結果を書き出す仕組みもありません。次の作業には「案 02 で」と自分で伝えることになります。

[注釈付きの PR レビュー](https://thariqs.github.io/html-effectiveness/03-code-review-pr.html)は、変更の要約、ファイルごとの危険度(safe / worth a look / needs attention)、行番号付きの diff、行の横の指摘でできています。指摘には Blocking と Nit が付き、「onMutate で cancelQueries を呼んでいないので、再取得が楽観的更新を上書きする」のように該当行の横に書かれます。needs attention のファイルから開き、指摘が指す行が本当にその diff にあるかを確かめる読み方になります。ページには「テストはローカルで通った」とありますが、これはページを書いた側の記述で、実行した証拠ではありません。末尾の「次にやること」3 件は、そのまま修正依頼に使えます。

[トリアージボード](https://thariqs.github.io/html-effectiveness/18-editor-triage-board.html)は、24 枚のチケットを Now / Next / Later / Cut の列へドラッグし、「Copy as markdown」で並びを書き出します。スクリプトを読むと、書き出されるのは列ごとの件数と見積もりポイント、各チケットの ID・題・タグ・見積もり・担当者です。列の理由の一文は操作から作られず、あらかじめ決められた文でした。[フィーチャーフラグのエディタ](https://thariqs.github.io/html-effectiveness/19-editor-feature-flags.html)も同じ型で、前提のフラグが off のまま有効にすると警告が出て、変更した行だけを「Copy diff」で取り出せます。人が見て決め、決めた結果を文字にして渡すところまでが 1 枚で済みます。原文が言う「ループが短くなる」はここだと思います。

## Go の API 変更に当てはめる

ここからは私の考えで、試してはいません。

注文キャンセル API に冪等性キーを足す変更を頼むとします。実装に入る前に、次の内容を 1 ページにまとめさせます。

- データの流れ(リクエスト、ハンドラ、DB トランザクション、レスポンス)を SVG で
- 失敗時の挙動(タイムアウト、同じキーの再送、コミット済みなのに応答が届かなかった場合)を表で
- 上の失敗に対応するテスト観点
- 未決事項。「キーの保存期間は?」「同じキーで中身が違ったら 409 か 422 か」を、ラジオボタンで選べるように

```mermaid
flowchart LR
  A["変更の依頼"] --> B["HTML を 1 枚作らせる"]
  B --> C["人が未決事項を選ぶ"]
  C --> D["決定を Markdown でコピー"]
  D --> E["新しいセッションで実装"]
```

効くのは未決事項の欄です。エージェントが黙って決めていた前提が、答えられる質問の形で表に出ます。長い計画の途中に埋もれていた「たぶんこうする」が、選択肢になります。

PR の説明に使うときは、注釈のある行を元の diff かホスティング側の差分画面で開き直し、テストは HTML の記述ではなく CI のログで確かめます。注釈は読む順番を決めるために使い、根拠は元の diff と CI に置きます。

## Markdown と HTML

原文の著者はほぼ HTML 一本なので、この表は著者の立場とは別に、私が整理したものです。

| 観点 | Markdown | HTML |
| --- | --- | --- |
| 手で編集 | 簡単 | 面倒。エージェントに頼む前提 |
| Git での差分 | 行単位で読める | タグやスタイルが混ざり読みにくい |
| 図・横並びの比較 | ASCII アート程度 | 表、SVG、グリッドで素直に作れる |
| 操作 | できない | フォーム、ドラッグ、書き出しボタン |
| 共有 | リポジトリ上なら表示される | ファイルを開けば見られる。置き場所は別に要る |
| 生成量・保守 | 少ない | 多い。使い捨てなら保守は要らない |

残すものか、見比べるものか、で分けるのがよいと思います。確定した設計判断や ADR は Git で履歴を追うので Markdown に残します。選択肢を見比べる段階や未決事項を確かめる段階は HTML にして、決まった結果だけを Markdown で書き出してリポジトリに入れます。原文の著者は、探索、実装計画、UI 案を別々の HTML にして残し、後の実装や検証のセッションに渡すとも書いていて、残すかどうかも用途で決めてよさそうです。

## 試せるプロンプト

どちらも出力は 1 枚で完結する HTML で、外部ライブラリ、CDN、ビルドには頼らず、ブラウザでファイルを開くだけで見られます。

実装案の比較:

```text
{対象のファイル or ディレクトリ} を読んで、{やりたい変更} の実装案を 3 つ出してください。
名前だけ違う案ではなく、方針が違う案にしてください。

出力は {出力ファイル名}.html の 1 枚にしてください。外部ライブラリ、CDN、フォントの読み込みは使わず、CSS と JavaScript は同じファイルに書いてください。
画面の構成:
- 上部に「前提と制約」
- 中央に 3 案を横並びのカード。各カードに変更するファイル、コードの抜粋、利点、欠点、壊れうる箇所
- 下部に比較表(観点は {互換性、テストのしやすさ、変更量、運用の手間})
- 別枠に「未決事項」。人に確認が必要なことをラジオボタンで選べるようにする
- 「選んだ結果を Markdown でコピー」ボタン。選んだ案と未決事項への回答を Markdown で出す
推薦する案には、根拠にしたコードやファイル名を添えてください。確認できていないことは「未確認」と書いてください。
```

PR レビュー補助:

```text
git diff {基点}...{対象} の差分を読んで、レビュー補助の HTML を作ってください。
私は {注目したい箇所(例: リトライとトランザクション境界)} に詳しくないので、そこを重点的に説明してください。

出力は {出力ファイル名}.html の 1 枚にしてください。外部ライブラリと CDN は使わず、CSS と JavaScript は同じファイルに書いてください。
画面の構成:
- 上部に変更の要約(5 行以内)
- ファイルごとの危険度一覧
- 実際の diff を行番号付きでそのまま表示し、注釈は該当行の横に置く
- 注釈は Blocking / Nit / 質問 で色分けし、diff 内の行番号を必ず付ける。diff から確認できないことは「推測」と書く
- テストは、実行して確かめたものと読んだだけのものを分け、実行していなければ「未実行」と書く
- 末尾に「次にやること」と、「指摘を Markdown でコピー」ボタン
```

## 補足: Artifacts との違い

ここまでは、手元で作った HTML をブラウザで開く話です。後から Claude Code に入った [Artifacts](https://code.claude.com/docs/en/artifacts) は、セッションから claude.ai 上の非公開 URL にページを公開する機能です。公式ドキュメントは、注釈付き diff での PR の説明や、実装案の横並びを使い道に挙げています。`/login` でのサインインが必要で、共有の範囲はプランで変わります。

## 出典

- [Thariq Shihipar, Using Claude Code: The unreasonable effectiveness of HTML(Claude ブログ、2026 年 5 月 20 日)](https://claude.dev/blog/using-claude-code-the-unreasonable-effectiveness-of-html/)
- [同じ著者による X の元投稿(2026 年 5 月 8 日)](https://x.com/trq212/status/2052809885763747935)
- [デモ集 The unreasonable effectiveness of HTML — examples](https://thariqs.github.io/html-effectiveness/)
- [デモ: 実装案の比較(debounce 検索)](https://thariqs.github.io/html-effectiveness/01-exploration-code-approaches.html)
- [デモ: 注釈付き PR レビュー](https://thariqs.github.io/html-effectiveness/03-code-review-pr.html)
- [デモ: トリアージボード](https://thariqs.github.io/html-effectiveness/18-editor-triage-board.html)
- [デモ: フィーチャーフラグのエディタ](https://thariqs.github.io/html-effectiveness/19-editor-feature-flags.html)
- [Claude Code ドキュメント: Share session output as artifacts](https://code.claude.com/docs/en/artifacts)
