---
title: "Cloudflare が 2027 年中にポスト量子暗号へ全面移行する計画と、Go のバックエンドで確認しておくこと"
date: 2026-12-04T08:32:14+09:00
slug: "2026-12-04-cloudflare-post-quantum-2027-plan"
categories: ["新機能"]
tags: ["Cloudflare", "ポスト量子暗号", "Go"]
---
Cloudflare が 12 月 3 日に、全製品をポスト量子暗号(PQC)にする期限を 2029 年から 2027 年へ[前倒しすると発表しました](https://blog.cloudflare.com/project-quantum-leap/)。Cloudflare の後ろで Go のサービスを動かしている身としては、自分が何もしなくても守られている範囲と、自分で動く必要がある範囲を知りたくなります。発表の中身をそこに絞って書きます。

## 先に済んだ暗号化と、後回しだった認証

通信の保護には、中身を隠す暗号化(鍵交換)と、相手が本物だと確かめる認証(証明書、トークン)があります。Cloudflare は暗号化を先に移行しました。通信を今のうちに録画しておいて、将来破れるようになってから読む攻撃が考えられるので、長く秘密にしたい通信ほど急ぐ必要があったからです。認証は、将来破られても過去の会話は読まれません。破れるようになる前に移行すれば間に合うので、後回しにできた、という説明です。

その結果、いまブラウザからの接続の 73% は PQC で暗号化されていますが、相手の確認に使う証明書は従来のままです。前倒しの対象は、この残っていた認証の側です。Cloudflare は理由として、AI を使った研究の進展と、インターネット全体の入れ替えに数年かかり得ることを挙げています。

## 予定

証明書側の鍵になるのが MTC(Merkle Tree Certificates)です。証明書の仕組みを PQC 向けに作り直す IETF の[ドラフト](https://datatracker.ietf.org/doc/draft-ietf-plants-merkle-tree-certs/)で、Cloudflare は Chrome との試験運用を終えたと書いています。

| 期限 | 内容 |
|---|---|
| 2026 年末 | 社内 CA など主要コンポーネントが PQC に対応 |
| 2027 年 Q1 | MTC 証明書を発行できる状態にする(最初の発行は 2027 年初めの予定、無料) |
| 2027 年 Q2 | 社内・顧客向けインターフェースで PQC の JWT、暗号化と認証付きの TLS・SSH に対応 |
| 2027 年中 | 全製品と内部基盤が PQC になる。重要なベンダーにも PQC を義務づける |

## 区間ごとの対応状況

自分のサービスに関係する区間を、ブログの記述どおりに並べるとこうなります。

```mermaid
flowchart LR
    V["訪問者"] -->|"暗号化: 対応済み(2022年から既定)"| C["Cloudflare"]
    C -->|"暗号化: 対応済み / 認証: プライベートCAで対応済み"| O["オリジン"]
    C -->|"暗号化: 対応済み / 認証: 近日対応"| T["Tunnel"]
    T --> O2["未対応のオリジン"]
    C -->|"暗号化: 対応済み / 認証: 作業中"| S["Access for Infrastructure SSH"]
```

Cloudflare One(SASE)は、すべての接続口で PQC の鍵合意に対応済みで、IPsec も含みます。PQC 証明書は作業中です。

オリジンのソフトウェアをすぐには更新できないなら、Tunnel の内側に置くのが Cloudflare の勧める手です。トンネル区間は今日から PQC で暗号化されます。「プライベート CA で認証に対応済み」の中身は、ブログからリンクされている別記事に書かれているようですが、そちらは読んでいません。

## Go のオリジンで見ること

[Go 1.24 のリリースノート](https://go.dev/doc/go1.24)によると、ハイブリッド方式の鍵交換 X25519MLKEM768 が crypto/tls に入り、`Config.CurvePreferences` が nil なら既定で有効です。Go 1.24 以降でビルドしていて、`CurvePreferences` を絞っていなければ、鍵交換は設定なしで PQC 対応になります。逆に、古い Go のままのサービスや、曲線を固定している実装は見直す対象です。リリースノートには、大きな ClientHello を扱えない古いサーバーとの間でハンドシェイクがタイムアウトすることがあり、`GODEBUG=tlsmlkem=0` で戻せるとも書かれています。ただし私の手元には Go が入っておらず、実際のハンドシェイクで確かめてはいません。

SSH は手元で見られました。OpenSSH 10.0 では `ssh -Q kex` に `mlkem768x25519-sha256` が出てきて、`ssh -G` で表示される既定の kexalgorithms の先頭もそれでした。クライアント側の SSH は、すでに PQC の鍵交換を優先しています。

認証については、2027 年 Q1 と Q2 に Cloudflare 側が動きます。私は、そこまでの間に、自分のサービスの JWT の署名アルゴリズムを差し替えられる作りになっているかを洗い出しておくのがよいと思います。ここは Cloudflare の資料にある話ではなく、私の見立てです。

## 前倒しの根拠になった共同声明

Cloudflare は前倒しの理由の一つに、NSA、CISA、ONCD の[共同声明](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662453/joint-statement-from-oncd-nsa-and-cisa-on-recent-advances-in-cryptographic-and/)を挙げています。声明は、AI 企業が「現在使われている暗号の一部の安全性に影響する発見」を公表したと述べ、現時点の評価は「それらの暗号に対する差し迫った広範な脅威ではない」としています。そのうえで、産業界と政府は基盤を「速やかに」アップグレードする必要があると続けます。

読んでいて意外だったのは、声明が量子コンピュータにまったく触れず、話の中心が AI の発見であることです。どのアルゴリズムが影響を受けるのかも、いつ破れ得るのかも書かれていません。Cloudflare が 2 年前倒しにした根拠は、この声明だけでは決まらないので、自社の分析も合わせて判断したと書いているのだと思います。

## 出典

- [Project Quantum Leap: Cloudflare will be fully post-quantum in 2027](https://blog.cloudflare.com/project-quantum-leap/)(Cloudflare、2026-12-03)
- [Joint Statement from ONCD, NSA, and CISA on Recent Advances in Cryptographic and Cybersecurity Capabilities](https://www.nsa.gov/Press-Room/Press-Releases-Statements/Press-Release-View/Article/4662453/joint-statement-from-oncd-nsa-and-cisa-on-recent-advances-in-cryptographic-and/)
- [Go 1.24 Release Notes](https://go.dev/doc/go1.24)
- [Merkle Tree Certificates(IETF ドラフト)](https://datatracker.ietf.org/doc/draft-ietf-plants-merkle-tree-certs/)
