---
title: "エージェントごとに短命の認可を発行する Workload Authorization Grant を読んでみた"
date: 2026-12-10T07:36:23+09:00
slug: "2026-12-10-workload-authorization-grant"
categories: ["新機能"]
tags: ["Workload Authorization Grant", "MCP", "Claude Managed Agents"]
---
複数のエージェントから MCP サーバーや SaaS の API を呼ぶとき、API キーを 1 本だけ環境変数に入れて全員で使い回している構成は珍しくないと思います。12 月 8 日に Anthropic が出した [Workload Authorization Grant（WAG）の紹介記事](https://claude.com/resources/articles/workload-authorization-grant)は、この構成の問題を OAuth の範囲内で解こうとするものです。紹介記事と、元になっている [IETF の個人ドラフト（draft-carleton-workload-authz-grant-02）](https://datatracker.ietf.org/doc/html/draft-carleton-workload-authz-grant)を読んだので、何ができて何がまだ決まっていないのかを書きます。

## 共有キーで困ること

紹介記事は、共有 API キーやサービスアカウントだと次のようになると書いています。

- どのエージェントが呼んだのか、受け側にはわからない
- エージェントが必要以上の権限を持ちがちになる
- 1 台を止めたいだけなのに、全員分のキーを替えることになる

ドラフトの序論は、原因を登録の手間に置いています。エージェントは顧客ごと・チャンネルごと・リポジトリごとに作っては消されるので、1 つずつ認可サーバーに登録するのは現実的ではありません。そこで結局、導入先のエージェントは全部 1 つの資格情報を共有し、個々の行動の帰属が失われる、という説明です。WAG はこの登録をなくす方向で設計されています。

## 流れ

ドラフトの概要（Section 3）を図にしました。

```mermaid
sequenceDiagram
    participant A as 管理者
    participant P as エージェント基盤の WIdP
    participant G as エージェント
    participant S as 認可サーバー
    participant R as MCP サーバー
    A->>S: WIdP を信頼先として一度だけ登録
    P->>G: エージェントを作成し識別子を割り当て
    Note over P,S: この時点で S と R には何も送られない
    G->>P: 認可グラントを要求
    P->>G: 署名した JWT
    G->>S: jwt-bearer で token 要求
    S->>G: access token
    G->>R: access token 付きでリクエスト
```

登録の単位がエージェントではなく、エージェント基盤の Workload Identity Provider（WIdP）である点が肝です。ドラフトによると、この登録は [RFC 7591](https://rfc-editor.org/rfc/rfc7591) のクライアント登録とは別物で、client_id もシークレットも発行されません。初めて見る `sub` でも、登録済み WIdP の署名があれば拒否されません。

トークン要求自体は普通の OAuth です。`grant_type` は [RFC 7523](https://rfc-editor.org/rfc/rfc7523) の jwt-bearer で、`assertion` に WAG を入れ、`resource` で対象を指定します。認可サーバーに新しいエンドポイントは要りません。

エージェントの識別子は `sub` に入ります。不透明で変更されず、同じ WIdP の下で一意で、別のエージェントに再割り当てしてはいけない、とドラフトは定めています。受け側は記録を `sub` だけで引かず、WIdP と `sub` の組で紐づけなければなりません。別の基盤が同じ文字列を使っても混ざらないようにするためでしょう。

## 何を許可するかは受け側が決める

WAG 自体は「このエージェントに何を許すか」を決めません。ドラフトの Section 6.2 では、認可サーバーが WIdP の登録時に自分のポリシーを決め、WIdP が WAG に載せる claim を権限に対応づけます。例では `roles: ["databases-team"]` という claim が、チケット管理では「読み取りとコメント」に、ログ基盤では「チームと同じ権限」に対応づけられています。どの claim が来て、どの権限に写すかはドラフトの範囲外です。

したがって、共有キーの「権限が過大になる」問題は、WAG を入れただけでは解決しません。エージェントごとに絞れる土台ができるだけで、絞り方は受け側が書きます。

`nickname` という自由記述の claim もあります。重複も変更もでき、人や他のエージェントになりすませるので、認可判断にも識別子にも使ってはいけない（MUST NOT）とされています。画面に出る名前を判断に使ってしまう実装を、仕様の側で先に禁じているわけです。

## 対応状況

紹介記事によると、2026 年 12 月 8 日時点では次のとおりです。

- エージェント基盤: Claude Tag が公開ベータ、Claude Managed Agents が非公開ベータ（ホスト型とセルフホスト型）。Managed Agents は credential vault から WAG を発行し、長時間動くエージェントが API キーを保存せずに MCP サーバーへ届くようにします
- MCP サーバー: Datadog と PostHog が対応
- IdP: Defakto が対応済みで、Okta は対応を構築中

ドラフトの共著者は Anthropic、Defakto、Okta、OpenAI、Ping Identity のエンジニアだそうです。

## 採用判断で気にすること

ドラフトの冒頭には「早期の探索的な個人ドラフトで、ワーキンググループの文書ではなく、出荷済みや確約された設計を表すものではない。すべての側面が変更・撤回され得る」とあります。紹介記事は「オープン標準」と呼んでいますが、ドラフトの位置づけはまだここです。MCP サーバーを公開する側がいま実装するなら、仕様変更への追従コストは見込んでおく必要があります。

ドラフト自身が未解決として挙げている点も、実装に響きます。

- 持ち主の証明がありません。グラントは bearer なので、盗まれたら提示した側が使えます。sender-constrained なトークンなどで強化するかどうかは未決です
- 同じ `jti` の再提示を、認可サーバーに必ず拒否させるかが未決です。RFC 7523 ではこの検査は任意で、ドラフトはそれを必須に変えるかどうかを決めていません。盗まれた assertion の価値は、短い有効期限と `aud`、可能なら `jti` の単回使用で抑える、というのがドラフトの整理です
- 初回の assertion で受け入れるので、基盤側でエージェントを作るだけで、受け側に状態が増えていきます。ドラフトは WIdP ごとに新規エージェントの上限を設ける案を挙げています
- 同じ issuer を複数のテナントが共有する場合、テナントを区別する claim を登録に含めないと、その issuer 配下の全 WIdP を信頼することになります

対象範囲にも注意が要ります。ドラフトが扱うのは、エージェントが自分自身の権限で動く場合だけです。ユーザーの代理で動くアクセスは対象外で、委任の仕組みと組み合わせる意図は書かれていますが、中身は別の話です。紹介記事には、Datadog のエージェントが WAG で MCP サーバーにサインインし、ユーザーのためのタスクをこなすという例がありますが、そのときの権限がどう決まるのかは、記事からは読み取れませんでした。

## 実装する側にとって

運用の分担が変わります。管理者は信頼する基盤を一度登録すれば済み、エージェントが増えるたびの登録作業がなくなります。代わりに受け側は、どの基盤のどの claim をどの権限に写すかというポリシーを持つことになります。共有キーを置き換えたいなら、まず使っている MCP サーバーが WAG に対応しているか、認可サーバーを自前で持っているかを確認するところからだと思います。認可サーバーを自分で書く場合は、ドラフトの Section 6.1 が実装チェックリストとして読みやすいです。`typ` が `oauth-wag+jwt` であること、署名は登録済み issuer の鍵だけで検証し assertion 内の鍵情報は使わないこと、`sub` と `jti` は一致した登録の範囲内でだけ解釈すること、などが並んでいます。

## 出典

- [Workload Authorization Grant: an open standard for secure agent access（Claude、2026-12-08）](https://claude.com/resources/articles/workload-authorization-grant)
- [draft-carleton-workload-authz-grant-02（IETF Internet-Draft）](https://datatracker.ietf.org/doc/html/draft-carleton-workload-authz-grant)
- [RFC 7523: JWT Profile for OAuth 2.0 Client Authentication and Authorization Grants](https://rfc-editor.org/rfc/rfc7523)
- [RFC 7591: OAuth 2.0 Dynamic Client Registration Protocol](https://rfc-editor.org/rfc/rfc7591)
