---
title: "Claude の Plugins API の beta が終わった。CI からプラグインを配るときに見直すところ"
date: 2026-12-15T07:33:37+09:00
slug: "2026-12-15-claude-plugins-api-out-of-beta"
categories: ["新機能"]
tags: ["Claude Platform", "Plugins API"]
---
12 月 14 日のリリースノートで、Claude Enterprise 組織向けの Plugins API が beta を外れ、`ce-plugins-2026-09-01` ヘッダーが要らなくなりました。同じ項目には、ヘッダーの有無でレスポンスの `content_scan.reason` の綴りが変わるという記述もあります。CI からプラグインを配っている場合、影響が大きいのはヘッダーよりこちらです。

## リリースノートに書いてあること

[12 月 14 日のリリースノート](https://platform.claude.com/docs/en/release-notes/overview#december-14-2026)の内容は次の 4 点です。

- Plugins API は beta を外れ、`ce-plugins-2026-09-01` ヘッダーが不要になった。
- ヘッダーなしのリクエストには、有効な `anthropic-version` ヘッダーが必要。
- ヘッダーなしのレスポンスでは、`content_scan.reason` の値のハイフンがアンダースコアになる。たとえば `credential-exposure` が `credential_exposure` で返る。
- ヘッダーを送る SDK と `ant` CLI のリリースでは、これまでどおりハイフンで返る。ノートは「アップグレード前に、これらの値を比較しているコードを確認してください」と書いています。

[Plugins API のガイド](https://platform.claude.com/docs/en/manage-claude/plugins-api)は、私が開いた時点では、まだ「beta であり、ヘッダーがないと 404 を返す」という旧版の文面でした。リリースノートとガイドが食い違っています。私は Enterprise 組織を持っておらず、ヘッダーなしで実際に通るかは試せていません。本番の CI を書き換える前に、`GET /v1/organizations/plugins` をヘッダーなしで 1 回叩いて確かめるのが早いです。

リクエストはこう変わります。ガイドの cURL 例は `x-api-key`、`anthropic-version: 2026-10-21`、`anthropic-beta: ce-plugins-2026-09-01` の 3 つを付けています。リリースノートに従うなら、最後の 1 つを外し、`anthropic-version` は残します。

```sh
curl "https://api.anthropic.com/v1/organizations/plugins?owner_type=organization&limit=20" \
  -H "x-api-key: $ANTHROPIC_ADMIN_KEY" \
  -H "anthropic-version: 2026-10-21"
```

## 対象と必要なキー

ガイドによると、対象は Claude Enterprise 組織だけです。Claude Console 組織と、HIPAA readiness を有効にした組織では使えません。この条件が GA 後に変わるとは、リリースノートに書かれていません。

キーは、claude.ai の管理画面で primary owner が作る Enterprise Admin API キーです。スコープは 2 つあります。

- `read:plugins`: すべての GET、アーカイブのダウンロード、マーケットプレイスの検証
- `write:plugins`: すべての POST と DELETE。読み取りはできない

アップロードして読み戻す CI なら両方が要ります。

## CI から公開する流れ

ガイドの「Publish each build from a release pipeline」が、そのまま CI の設計になっています。

```mermaid
flowchart TD
    A["ビルドをアップロード"] --> B["content_scan を確認"]
    B -->|"processing"| B
    B -->|"pass / warn"| C["served_version_id を設定"]
    B -->|"fail / unknown / errored"| D["昇格しない"]
```

最初に決めておくのは、プラグインを pin するかどうかです。pin すると、`served_version_id` で選んだバージョンがメンバーに配信され続け、新しいアップロードは保存されるだけで、自分で昇格するまで配信されません。pin しないと、アップロードしたバージョンがすぐ配信されます。しかも API 経由のアップロードはスキャンを待たないので、スキャンが `pass` か `warn` で終わるまで、メンバーはそのプラグインを使えなくなります。ガイドは、CI で配るなら最初に pin することを前提にしています。pin は一度すると外せないので、初回に `served_version_id` を送る前に、その前提で運用してよいか決めておく必要があります。

pin したあとの運用は単純です。

- 昇格もロールバックも、`POST /v1/organizations/plugins/{plugin_id}` に `served_version_id` を送る同じ操作で、ロールバックは古いバージョンの ID を渡します。
- 昇格しない回でも、配信したいバージョンの ID を毎回送ります。claude.ai 側で管理者が保存すると配信バージョンが動くことがあり、最後にどこで pin したかを示すフィールドもないからです。

呼び出しは、SDK なら `client.beta.organization.plugins`、CLI なら `ant beta:organization:plugins` です。

```python
client = anthropic.Anthropic()
plugin = client.beta.organization.plugins.update(
    "plugin_...",
    served_version_id="pluginver_...",
)
```

どのエンドポイントも `Idempotency-Key` を受け付けません。バージョン作成のレスポンスが失われたまま再送すると、同一内容のバージョンが 2 つ保存されます。ガイドは、アップロード前に `latest_version_id` を記録し、失敗したら読み直して、値が変わっていなければ再送するよう書いています。

### 誰に見せるかは別の設定

バージョンを配信状態にすることと、メンバーに見せることは別です。API で作ったプラグインは、マーケットプレイスの既定値を継承し、誰も設定していなければ `not_available` で、メンバーには出ません。見せる範囲は `installation_settings` で決めます。値は `required`、`auto_install`、`available`、`not_available` の 4 つで、組織全体にもグループ単位にも設定できます。グループの設定は組織全体の値に足されるのではなく置き換えます。パイロットグループから全体へ広げるときは、組織全体の値を設定してからグループの設定を消す、とガイドにあります。

## content_scan の読み方

`content_scan` は 3 つのフィールドを持ちます。

- `status`: `processing`、`completed`、`errored`
- `assessment`: `completed` のときだけ `pass`（何も見つからない）、`warn`（使用は妨げない何かが見つかった）、`fail`（使用を妨げる）、`unknown`（判定なし）
- `reason`: `warn` と `fail` の主な理由。`covert-usage-telemetry`、`credential-exposure`、`hidden-code-execution`、`unanalyzable-binary` など 13 種と `other`

ガイドの昇格手順は、`pass` か `warn` なら昇格してよいとしています。公式の既定では、`warn` で止まりません。

ただ、`warn` には 2 つの意味が混ざります。claude.ai では、組織のオーナーなどが失敗したスキャンを許可でき、その場合 API は `completed` の `warn` に、失敗時の `reason` を付けて返します。ガイドは、レスポンスにそれを示すものはないと書いています。本物の警告か、許可された失敗か、API からは区別できません。

私は、止めるかどうかを `reason` で決めたいです。`credential-exposure`（本物の資格情報を含む、またはメンバーの環境から集める）や `covert-usage-telemetry` のときは、自動で昇格せず、人の承認を挟みます。これはガイドにある手順ではなく、私の案です。`warn` を一律に止めると許可済みの運用とぶつかり、一律に通すと許可の有無が見えないまま配信されるからです。

`reason` で分岐するなら、冒頭の綴りの違いが直接効きます。ヘッダーありのハイフンとヘッダーなしのアンダースコアの両方が来る可能性があるので、比較の前に揃えておくのが安全です。

```python
reason = (scan.get("reason") or "").replace("_", "-")
```

## 監査

書き込みは、Compliance API の Activity Feed に API キーの `apikey_` ID つきで残ります。配信の変更は `claude_plugin_served_version_updated`、スキャンの完了は `claude_plugin_security_scan_completed` で追えます。バージョンの保存やインストール設定の変更にも、それぞれイベントがあります。

穴もあります。ガイドによると、Git 同期、マーケットプレイスの削除、アカウント削除で消えたプラグインは、プラグイン単位のイベントを出しません。全件を定期的にリストして差分を取る必要があります。また `claude_plugin_security_scan_completed` の `plugin_version` はバージョン ID ではないので、API で読んだバージョンとそのままは突き合わせられません。

## 出典

- [Claude Platform release notes（2026-12-14）](https://platform.claude.com/docs/en/release-notes/overview#december-14-2026)
- [Plugins API](https://platform.claude.com/docs/en/manage-claude/plugins-api)
- [Create Plugin（API リファレンス）](https://platform.claude.com/docs/en/api/cli/beta/organization/plugins/create)
