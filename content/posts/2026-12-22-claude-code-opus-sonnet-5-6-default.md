---
title: "Opus 5.6 / Sonnet 5.6 への切り替えで、cron や CI のジョブが壊れうる箇所"
date: 2026-12-22T07:33:15+09:00
slug: "2026-12-22-claude-code-opus-sonnet-5-6-default"
categories: ["新機能"]
tags: ["Claude Code", "Claude Opus 5.6", "Claude Sonnet 5.6"]
---
Claude Code を v2.1.354 に上げると、何もしなくても Opus と Sonnet の既定が 5.6 になります。12 月 21 日の[リリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.354)にそう書いてあります。価格は Opus 5.5 と同じなので気軽に上げたくなりますが、[移行ガイド](https://platform.claude.com/docs/en/models/opus-5-6/migration-guide)は冒頭で、モデル ID だけ差し替えると 5.5 で動いていたリクエストが 400 になりうると書いています。対話なら出たエラーを見て直せます。cron や CI のように人が見ていないジョブは、静かに失敗するか固まったままになるので、先にそこを洗い出しました。

結論を先に言うと、無人のジョブはまずモデルを固定し、5.6 へは 1 つずつ移すのが安全だと私は思います。固定の仕方は後半に書きます。

## 仕様と価格

[Opus 5.6 の概要ページ](https://platform.claude.com/docs/en/models/opus-5-6/overview)によると、Opus 5.6 は 1M コンテキスト、最大出力 128K、価格は入力 $4 / 出力 $20（100 万トークンあたり）で、移行ガイドには Opus 5.5 と同価格とあります。知識カットオフは Oct 2026 です。同じ比較表で、Sonnet 5.6 は $2 / $10、1M、128K、Oct 2026 です。

effort の既定値は Opus も Sonnet も medium です。Opus は 5.5 から変わりませんが、Sonnet は [5.5 の high から下がっています](https://platform.claude.com/docs/en/models/sonnet-5-6/whats-new-sonnet-5-6)。high のまま使うなら明示が要ります。

## Claude Code で起きること

リリースノートによると、次のとおりです。

- 保存済みの Opus 5.5 / Sonnet 5.5 の選択は 5.6 に移ります。設定ファイルに書いたモデル ID はそのままで、戻すには `/model claude-opus-5-5` を使います。
- 5.6 では effort が medium から始まり、5.5 向けに保存した effort や自動コンパクトのウィンドウは引き継がれません。`/effort` と `/autocompact` で設定し直します。
- Enterprise では 5.6 は最初オフで、管理者が許可するまで既定は Opus 5.5 のままです。
- 既定の Opus は 30 日のデータ保持が必要なモデルになりました。組織が ZDR の確認を受けていなければ、5.5 に留まるには `ANTHROPIC_DEFAULT_OPUS_MODEL` を設定します。

## API でモデル ID だけ替えると 400 になるもの

[Opus 5.6 の変更点](https://platform.claude.com/docs/en/models/opus-5-6/whats-new-opus-5-6)で、壊れ方がはっきりしているものです。

**データ保持。** 30 日保持が必須で、満たさないと Claude API は 400 を返します。ZDR の組織は、その契約で 5.6 が使えるかを先に確かめます。使えなければ、30 日保持を有効にしたワークスペースから呼ぶ手があります。設定はワークスペース全体に効くので、ZDR が必要な処理は別のワークスペースに残します。

**thinking の扱い。** Opus 5.6 も Sonnet 5.6 も thinking は常にオンです。`thinking: {"type": "disabled"}` は 400 で、Sonnet 5.5 で使えた `between_tools` も [Sonnet 5.6 では 400](https://platform.claude.com/docs/en/models/sonnet-5-6/whats-new-sonnet-5-6) です。思考を減らすなら `output_config.effort` を `low` にします。応答が thinking ブロックから始まるので、`content[0].text` のように位置で読むコードも壊れます。

**thinking ブロックの再送。** ツール結果を返すとき、それ以前の system prompt、tools、messages が変わっていると「bound to a different conversation」の 400 になります。空の thinking ブロックを履歴から落としたり、MCP サーバーのツール一覧が途中で変わったりしても引っかかります。会話は追記だけにします。すでに編集の入った会話には、`thinking-binding-controls-2026-08-01` のベータヘッダーと `prefix_mismatch_behavior: "drop_block"` の組み合わせがありますが、出力トークンが増えうるので、公式も当座の策としています。

**構造化出力。** スキーマに合う出力を作れず、ステータス 200 のまま `schema_enforcement_failed` で終わることがあります。パースの前に stop reason を見て、失敗なら捨てて回数を決めてリトライします。`nullable` のような標準外のキーワードや、`localhost:8080` のように `:` を含む MCP サーバー名も 400 です。

## 無人ジョブで確認すること

Claude Code 経由か API 直かで、起きることが違います。

```mermaid
flowchart TD
    A["無人ジョブ"] --> B{"どう呼んでいる?"}
    B -->|"Claude Code (claude -p など)"| C["既定が 5.6 に変わる"]
    B -->|"API を直接"| D["ID を書き換えた時点で制約が効く"]
    C --> E["環境変数で固定してから移す"]
    D --> F["上の 400 の項目を先に点検する"]
```

Claude Code 側では、リリースノートの次の項目が効きます。

- `CLAUDE_CODE_EXTRA_BODY` で thinking を `disabled` か `between_tools` にしていると、Sonnet 5.6 でエラーになります。リリースノートでは Breaking 扱いです。設定を外すか、`between_tools` を受け付ける Sonnet 5.5 を固定します。
- 固定は `ANTHROPIC_DEFAULT_OPUS_MODEL` と `ANTHROPIC_DEFAULT_SONNET_MODEL` で行います。
- fast mode をオンにした新しいセッションは、Opus 5.6 が fast で動かない環境では 5.5 のままです。API では、使えない状況で `speed: "fast"` を付けるとエラーです。
- この版は `-p` の修正が多く、バックグラウンドのサブエージェントの報告前に終了する、10 分で止まる、`--json-schema` がコンテンツフィルターで止まったのに成功扱いにする、といったものが直っています。以前に妙な挙動があったジョブは、上げてから見直す価値があります。

Bedrock・Vertex・Foundry やセルフホストランナーを使っている場合は、5.6 のクォータやリージョンのプロファイルが無いと、リクエストが失敗するか固まります。リリースノートは両方の環境変数を設定するよう書いています。Bedrock は EU・日本・オーストラリアで 5.6 のプロファイルが無い間、古い Opus / Sonnet に留まり、`ANTHROPIC_BEDROCK_REGION_PREFIX=global` で全モデルが global に移ります。Mantle エンドポイントではまだ 5.6 が使えません。

thinking の再送と ZDR は、実際に 5.6 で一往復させないとわからない部分です。私は資料を読んだだけで、手元では試していません。

## 出典

- [Claude Code v2.1.354 リリースノート](https://github.com/anthropics/claude-code/releases/tag/v2.1.354)
- [Claude Opus 5.6 概要](https://platform.claude.com/docs/en/models/opus-5-6/overview)
- [What's new in Claude Opus 5.6](https://platform.claude.com/docs/en/models/opus-5-6/whats-new-opus-5-6)
- [Claude Opus 5.6 migration guide](https://platform.claude.com/docs/en/models/opus-5-6/migration-guide)
- [What's new in Claude Sonnet 5.6](https://platform.claude.com/docs/en/models/sonnet-5-6/whats-new-sonnet-5-6)
