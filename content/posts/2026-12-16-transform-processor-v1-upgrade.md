---
title: "transform processor が v1 になった。error_mode の既定値変更と、保証されない部分"
date: 2026-12-16T08:32:21+09:00
slug: "2026-12-16-transform-processor-v1-upgrade"
categories: ["新機能"]
tags: ["OpenTelemetry", "Collector"]
---
OpenTelemetry Collector の transform processor が、contrib の v1.6.0 から stable になりました。[公式ブログ](https://opentelemetry.io/blog/2026/transform-processor-v1/)によると、対象はトレース・メトリクス・ログで、1.x の間は設定と挙動の後方互換が約束されます。すでに使っている構成を上げるなら、気にするのは `error_mode` の既定値が変わったことと、保証の外に残った部分です。

## error_mode の既定が ignore になった

既定が `propagate` から `ignore` に変わりました。違いは次のとおりです。

| | statement が 1 つ失敗したとき | 気づく手段 |
|---|---|---|
| propagate | ペイロード全体が捨てられる。正常なデータも巻き込まれる | 入口の receiver の `otelcol_receiver_refused_*` が増える |
| ignore | その statement だけ飛ばされ、データは流れ続ける | `warn` ログ |

`error_mode` を書いていない構成は、上げた時点で `ignore` の挙動になります。「失敗したら止める」性質に頼っていたなら、明示的に戻します。

```yaml
processors:
  transform:
    error_mode: propagate
    log_statements:
      - set(log.attributes["environment"], "production")
```

起動オプションにも直すものがあります。

- `flatten_data` は `flatten.log` に置き換わりました。
- feature gate の `processor.transform.defaultErrorModeIgnore` と `processor.transform.ConvertBetweenSumAndGaugeMetricContext` は削除されました。ブログは、渡している場合は上げる前に外すよう書いています。

数バージョンまとめて上げるときは、contrib の CHANGELOG で `processor/transform` の項目を、今の版から v1.6.0 まで読むよう勧められています。

## 固定されたもの

設定のフィールドはすべて固定です。`error_mode`、`flatten`、各 `*_statements`、詳細設定の `context` / `conditions` / `statements` / `shared_cache`、グループごとの `error_mode` が入ります。項目の追加は minor で起こりえますが、削除や改名、意味の変更はしないとのことです。processor 固有の関数（`extract_sum_metric`、`convert_sum_to_gauge`、`merge_histogram_buckets`、`Parse*` 系、`set_semconv_span_name`）も、シグネチャと挙動が固定されます。自前の OTTL 関数を足したカスタム Collector を作っている場合は、`NewFactoryWithOptions`、`With*Functions`、`Default*Functions` が 1.x の間コンパイルできる扱いです。

context の書き方は、推論に任せるフラットなリストも、`context:` で明示するグループ形式も、どちらも v1 に含まれます。

```yaml
transform:
  log_statements:
    - set(log.attributes["environment"], "production")
```

```yaml
transform:
  log_statements:
    - context: log
      statements:
        - set(attributes["environment"], "production")
```

動いている設定を書き換える必要はありません。ただ、ブログは将来の v2 に残る形として、上の `log.attributes[...]` のように context を path に含める書き方を強く勧めています。新しく書く分はこちらにするつもりです。

## 保証の外にあるもの

ここは本番の設定に直接効きます。

- profiles は安定版ではありません。`profile_statements` という項目名は固定ですが、profiles の signal と `profile` context は開発中で、`processor.transform.enableProfiles` の gate の下にあります。ブログによると、この gate は既定で有効です。profiles を使う構成は、1.x の保証を当てにできません。
- `flatten.log` は設定項目として固定ですが、動かすには alpha の gate `transform.flatten.logs` が必要です。`flatten_data` から移すときは、設定と一緒に gate も足す必要があります。
- `xtransformprocessor` モジュールは 0.x のままで、`WithProfileFunctions`、`WithResourceFunctions`、`WithScopeFunctions` などの experimental な Go API はここにあります。
- OTTL の experimental な関数は、OTTL 側のルールと gate に従います。transform processor 固有の experimental 関数用に `processor.transform.enableExperimentalFunctions` もありますが、現時点でこの gate が解放する関数はまだ無いそうです。

## ignore で黙って失敗したとき

processor 固有のメトリクスはありません。Collector が processor 全般に出している `otelcol_processor_incoming_items`、`otelcol_processor_outgoing_items`、`otelcol_processor_internal_duration` はありますが、失敗の件数は出ません。件数が欲しければ、今のところ `warn` ログを数えるしかないと私は考えています。ブログの「これから」の節には、失敗した statement と condition を数えるメトリクスが予定として挙がっています（[issue #52158](https://github.com/open-telemetry/opentelemetry-collector-contrib/issues/52158)）。

statement が思った通りに効かないときは、Collector のログレベルを `debug` にします。OTTL が、statement グループごとに推論した context、各 statement の前後のデータ、condition の結果を出します。量は多いですが、context 推論が意図と違っていた場合の切り分けにも使えると思います。

## 上げる前に

1. `error_mode` を書いていない構成は、`ignore` で困らないか確認し、必要なら `propagate` を明示する
2. 起動引数から削除済みの feature gate 2 つを外す
3. `flatten_data` を使っていれば `flatten.log` と `transform.flatten.logs` に移す
4. `warn` ログを見られる状態にしておく

## 出典

- [Transform processor reaches v1（OpenTelemetry）](https://opentelemetry.io/blog/2026/transform-processor-v1/)
- [同記事の Markdown 原稿（保証の対象外の一覧と「これから」の節を確認）](https://raw.githubusercontent.com/open-telemetry/opentelemetry.io/main/content/en/blog/2026/transform-processor-v1.md)
- [失敗メトリクスの issue #52158](https://github.com/open-telemetry/opentelemetry-collector-contrib/issues/52158)
