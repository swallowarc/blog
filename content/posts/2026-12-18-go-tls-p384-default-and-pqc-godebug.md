---
title: "Go の TLS クライアントで P-384 が優先されるようになった。CPU 増加と GODEBUG の使い分け"
date: 2026-12-18T08:32:18+09:00
slug: "2026-12-18-go-tls-p384-default-and-pqc-godebug"
categories: ["新機能"]
tags: ["Go", "crypto/tls", "ポスト量子暗号"]
---
Go 1.26.12 と 1.27.5(どちらも 12 月 8 日リリース)で、`crypto/tls` クライアントの既定が変わりました。Go の公式ブログ [Go, 256-bit ECC, and Post-Quantum Cryptography](https://go.dev/blog/go-256ecc-pqc) によると、12 月 2 日に NSA が[ポスト量子暗号への即時移行を促す勧告](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF)を出したことを受けた変更です。外向きの HTTPS 呼び出しが多い Go のプログラムでは、アップデートすると CPU 使用量が目に見えて増えるかもしれません。ここでは TLS クライアントへの影響を中心に、ブログの内容と、そこから私が考えたことをまとめます。

## 何が変わったか

TLS 1.3 のクライアントは、ClientHello に「この方式で鍵交換するつもり」という key share を先に載せて送ります。サーバーがその方式に対応していれば 1 往復で済み、対応していなければやり直しで 1 往復増えます。

Go 1.26.12、1.27.5、1.28 以降、この key share が `X25519MLKEM768` と P-384 の 2 つだけになりました。以前は X25519 や P-256 も送っていました。加えて、クライアントも TLS 1.3 のサーバーも、既定で P-384 / P-521 を X25519 / P-256 より優先します。ブログは、これで一部の古いサーバーと X25519 や P-256 で接続してしまうのを避けられると書いています。

```mermaid
flowchart TD
    A["クライアントが ClientHello を送る<br/>X25519MLKEM768 と P-384 の key share"] --> B{"サーバーの対応"}
    B -->|"X25519MLKEM768 に対応"| C["そのまま接続"]
    B -->|"P-384 に対応"| D["そのまま接続"]
    B -->|"どちらにも非対応"| E["遅延が増える"]
```

ブログが明記しているのは図の 3 分岐までです。たとえば P-521 だけに対応するサーバーがどうなるかは、書かれていません。

## CPU はどれだけ増えるか

ブログの計測では、ハンドシェイク 1 回あたりのクライアント CPU 使用量は次のとおり増えます。

| 接続先 | 増加 |
| --- | --- |
| PQ 対応サーバー | 26〜33% |
| PQ 非対応の TLS 1.3 サーバー | 110〜147% |
| TLS 1.2 サーバー | 129〜175% |

PQ 対応サーバーの場合、ブログは原因を「サーバーの対応を知る前に key share を送るから」と説明しています。私の理解では、使わないかもしれない P-384 の鍵を毎回生成するぶんが余計になります。これはブログに明記されていない、私の推測です。非 PQ サーバーへの増加は、ブログによれば「セキュリティ上避けられない」コストで、[issue 83950](https://go.dev/issue/83950) で改善を進めているそうです。

## GODEBUG で何を選べるか

どの設定も、入れない限り既定の挙動は変わりません。ブログは、将来既定を変える可能性があると書いています。

| 設定 | 効果 |
| --- | --- |
| `tlsdemote256ecc=0` | 変更前の挙動に戻す |
| `tlskex=pq` | PQ 鍵交換と TLS 1.3 を必須にする。PQ 非対応の相手には接続できない |
| `tlskex=no256ecc` | 単独の X25519 / P-256 鍵交換だけを無効にする |
| `tlskex=no256ecc` と `tlsdemote256ecc=0` の併用 | PQ 対応サーバーへの余計なコストを避けられる。P-384 / P-521 対応の非 PQ TLS 1.3 サーバーには、1 往復増やして接続する |
| `tlsauth=no256ecc` | 証明書の P-256 と Ed25519 の鍵を拒否する。RSA、P-384、P-521、ML-DSA は動く |
| `tlsauth=pq` | 証明書の鍵を ML-DSA だけにする。チェーン全体に適用される。Go 1.26 では未対応 |

PQ 対応サーバーへの CPU 増加を避けたいなら、選択肢は `tlskex=pq` か、併用の 2 つです。前者は接続先が全部 PQ 対応だと言い切れるときだけ使えます。それ以外は併用のほうになります。ブログは `tlskex=no256ecc` を多くの環境で現実的として、可能なら今すぐ入れることを勧めています。

認証のほうは、公開 CA の証明書を使っているなら今できることはありません。Chrome、Apple、Mozilla、Microsoft が P-256 の CA を 2027 年 3 月 15 日までに信頼しなくする計画で、Go も公開チェーンで同様の変更を予定しています。自前の CA なら、ML-DSA 証明書(Go 1.27 以降)か、P-384、P-521、RSA を選べます。ただし ML-DSA のチェーンは、Go 1.27.4 で入れた変更のせいで、一部の TLS サーバーとの相互運用が壊れています。[issue 84037](https://go.dev/issue/84037) で調査中です。この問題が直るまで、ML-DSA 証明書を本番に入れるのは待ったほうがいいと私は思います。

## PQ 鍵交換を意図せず切っていないか

`crypto/tls` は Go 1.24 から `X25519MLKEM768` に対応し、優先もしています。ブログによると、次の 2 つがあると、これが無効になることがあります。

- `tls.Config.CurvePreferences` を自分で設定している
- `go.mod` の `go` が 1.24 より古い

昔のコードには、曲線を明示的に並べた設定が残りがちです。リポジトリ内を `CurvePreferences` で検索すると、すぐ見つかります。

## モジュールのチェックサムと FIPS

Go Checksum Database の透明性ログに、従来の Ed25519 署名に加えて ML-DSA-44 署名が付きました。Go 1.26.12、1.27.5、1.28 以降の `cmd/go` は両方を検証します。ブログは、新規・更新した依存の `go.sum` 行を取得する CI と、ローカルのツールチェーンを、これらのバージョンに上げるよう強く勧めています。古いツールチェーンも動きますが、今後も安全とは見なせないそうです。

FIPS 140-3 の設定では `GOFIPS140` の値に注意が必要です。検証済みの Go Cryptographic Module v1.26.0([CMVP 証明書 #5581](https://csrc.nist.gov/projects/cryptographic-module-validation-program/certificate/5581))が、ML-DSA を含む最初の版です。ところが `GOFIPS140=certified` は、Go 1.28 が出るまで v1.0.0 を指したままです。v1.0.0 でビルドすると、ML-DSA 関連のオプション、`tlsauth=pq`、チェックサム DB の ML-DSA 署名が使えません。ブログは `GOFIPS140=v1.26.0` を使うよう勧めています。詳細は [Go の FIPS 140-3 ドキュメント](https://go.dev/doc/security/fips140#go-cryptographic-module-v1260)にあります。

## SSH

`golang.org/x/crypto/ssh` の要点は、次のとおりです。

| 項目 | 内容 |
| --- | --- |
| 鍵交換 | v0.38.0 以降、Go 1.24 以上で `mlkem768x25519-sha256` を優先(OpenSSH 9.9 以降と交渉)。v0.62.0 以降は PQ、P-384、P-521、3072 ビット以上の DH を、`curve25519-sha256` などより優先 |
| PQ を必須にする | `KeyExchanges` を `[]string{ssh.KeyExchangeMLKEM768X25519}` にする。対応しない相手とは接続に失敗する |
| `KeyExchanges` を自分で設定している場合 | リストに `ssh.KeyExchangeMLKEM768X25519` が入っているか確認する |
| ホスト鍵・ユーザー鍵 | v0.60.0 以降、Go 1.27 以上で `ssh-mldsa44-ed25519` が使える(OpenSSH 10.6 以降の複合鍵)。ML-DSA 単独の鍵は v0.58.0 からあるが、OpenSSH は未対応 |

`ssh.FixedHostKey` を使っていると、Go のクライアントは PQ のホスト鍵を自分からは要求しません。既存の接続を壊さないためです。移行は、新しいホスト鍵をクライアントに配ってから、`ssh.ClientConfig.HostKeyAlgorithms` でそれを優先する、という順序になります。

## 出典

- [Go, 256-bit ECC, and Post-Quantum Cryptography(Go Blog、2026-12-17)](https://go.dev/blog/go-256ecc-pqc)
- [NSA の勧告 PDF](https://media.defense.gov/2026/Dec/01/2004039413/-1/-1/0/CSA_Immediate_Actions_Push_Toward_PQC.PDF)
- [Go の GODEBUG の説明](https://go.dev/doc/godebug)
- [Go の FIPS 140-3 ドキュメント](https://go.dev/doc/security/fips140#go-cryptographic-module-v1260)
- [issue 83950(CPU コストの改善)](https://go.dev/issue/83950)
- [issue 84037(ML-DSA チェーンの相互運用)](https://go.dev/issue/84037)
