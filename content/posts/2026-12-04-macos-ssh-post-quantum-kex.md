---
title: "Mac の SSH がポスト量子鍵交換を使っていないかを確かめて、~/.ssh/config で直す"
date: 2026-12-04T03:03:26+09:00
slug: "2026-12-04-macos-ssh-post-quantum-kex"
categories: ["tips"]
tags: ["OpenSSH", "macOS"]
---
「Mac の人は SSH の設定を今すぐ直して」という [X の投稿](https://x.com/sudo_overflow/status/2128369854063521822)が流れてきたので、本当かどうか確かめました。指摘は本当でした。ただ、どの Mac でも起きるわけではなく、同じ Mac でも更新のしかたで結果が変わるようです。

先に結論を書くと、問題はこうです。一部の Mac では、SSH の通信を暗号化する鍵の決め方として、**将来の量子コンピューターで解読されるおそれのある従来の方式**が優先されています。いま盗み見られても読まれることはありませんが、通信を保存しておいて何年も先に解読する、という攻撃には無防備です。手元の SSH はもっと安全な方式を使えるのに、Apple が配っている設定ファイルのせいで使っていない、というのが今回の話です。

## そもそも何が問題なのか

### SSH は最初に「鍵交換」をしている

SSH でサーバーにつなぐと、中身（打ったコマンド、表示された結果、転送したファイル）はすべて暗号化されて流れます。この暗号化に使う鍵は、接続のたびにクライアントとサーバーが話し合って新しく作ります。盗聴者に見られている回線の上で、2 人だけが知っている鍵を作る手順を「鍵交換（key exchange、略して kex）」と呼びます。SSH の設定項目 `KexAlgorithms` は、この鍵交換にどの方式を使うかの指定です。

鍵交換が破られると、その接続でやりとりした中身はすべて読めてしまいます。[OpenSSH の公式ページ](https://www.openssh.com/pq.html)も、SSH 接続の秘密は鍵交換にかかっている、と書いています。

### 量子コンピューターと「いま録って、あとで解読」

今回 Mac で選ばれている ecdh-sha2-nistp256 のような従来の鍵交換は、「普通のコンピューターでは現実的な時間で解けない数学の問題」を安全性の根拠にしています。ところが、十分な規模の量子コンピューターがあれば、この問題は解けると考えられています。

暗号を破れるほどの量子コンピューターは、まだできていません。OpenSSH の公式ページは、登場の見込みを 5〜20 年後、2030 年代半ばと見る人が多い、と紹介しています。

それでも今のうちに対策が要るのは、攻撃者が**暗号化された通信をいま保存しておき、量子コンピューターができてから解読する**ことができるからです。「store now, decrypt later（いま保存して、あとで解読）」と呼ばれる攻撃です。今日 SSH で流したパスワードや設定ファイルの中身が、10 年後に読まれるかもしれない、ということです。

### 「ポスト量子鍵交換」とは

「ポスト量子（post-quantum）」は、量子コンピューターでも解けないと考えられている別の数学の問題を土台にした暗号のことです。「量子コンピューターが登場した後（post）も使える暗号」という意味で、量子力学を使った暗号という意味ではありません。普通のコンピューターで普通に動きます。

ポスト量子の「鍵」という新しい鍵ファイルがあるわけではない点に注意してください。今回の話は、接続のたびに行う**鍵交換の方式**だけの話です。`~/.ssh/id_ed25519` のような手元の SSH 鍵は作り直す必要がありませんし、この記事の設定でも変わりません。

OpenSSH が使うポスト量子鍵交換は次の 2 つです。

- `mlkem768x25519-sha256`: ML-KEM（米国の標準化機関 NIST が標準化したポスト量子方式）と、従来の x25519 を組み合わせたもの。OpenSSH 10.0 からの既定
- `sntrup761x25519-sha512`: Streamlined NTRU Prime というポスト量子方式と x25519 を組み合わせたもの。OpenSSH 9.0 からの既定

どちらも、ポスト量子の方式と従来の方式を両方使う「ハイブリッド」です。新しい方式に将来弱点が見つかっても、少なくとも従来の方式と同じ強さは保てるように作られています（[OpenSSH の公式ページ](https://www.openssh.com/pq.html)の FAQ による）。

### Mac で起きていること

つまり、OpenSSH 自体はもう何年も前からポスト量子の鍵交換を既定で使うようになっています。クライアントとサーバーの両方が対応していれば、何も設定しなくても「あとで解読」の攻撃から守られるはずです。

ところが一部の Mac では、Apple が配る設定ファイルが従来方式の ecdh-sha2-nistp256 を優先させているため、相手のサーバーがポスト量子に対応していても、わざわざ古い方式でつないでしまいます。いますぐ何かが漏れるわけではありませんが、守れるはずの通信を守れていない、という状態です。以下では、その原因と確かめ方、直し方を書きます。

## 原因は Apple が配る 1 行

OpenSSH は、[9.0 からポスト量子の鍵交換 sntrup761x25519-sha512 を既定で使い](https://www.openssh.com/pq.html)、10.0 からは mlkem768x25519-sha256 を既定の先頭にしています。クライアントもサーバーも対応していれば、何もしなくてもポスト量子でつながるはずです。

ところが Mac では、Apple が同梱している `/etc/ssh/crypto.conf` に次の行があります。[Sudolabs の記事](https://sudolabs.nz/blog/macos-ssh-post-quantum-key-exchange-fix)と [Ronald Bradford さんの記事](https://ronaldbradford.com/blog/2026-07-21-macos-github-post-quantum-ssh)の両方が引用しています。

```text
KexAlgorithms ^ecdh-sha2-nistp256
```

`^` は「既定のリストの先頭に移す」という意味です。ほとんどのサーバーが ecdh-sha2-nistp256 にも対応しているので、SSH は先頭のそれを選びます。ポスト量子のアルゴリズムは消されたのではなく、後ろに回されただけです。

Linux の OpenSSH 10.0 で、この 1 行だけの設定ファイルを `-F` で渡して再現しました。

```sh
printf 'KexAlgorithms ^ecdh-sha2-nistp256\n' > mac.conf
ssh -G -F /dev/null example.com | grep ^kexalgorithms
ssh -G -F mac.conf example.com | grep ^kexalgorithms
```

出力の先頭だけ抜き出すと、こうなります。

```
kexalgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,...
kexalgorithms ecdh-sha2-nistp256,mlkem768x25519-sha256,sntrup761x25519-sha512,...
```

1 行目が素の既定値、2 行目が Apple の 1 行を足したあとです。Bradford さんが Mac で見た `ssh -G` の出力と同じ形になりました。

## 自分の Mac を確かめる

OpenSSH のバージョンを見ても分かりません。Bradford さんの Mac は OpenSSH 10.2 でしたが、ecdh-sha2-nistp256 が選ばれていました。見るのは実際にネゴシエートされた結果です。

```sh
ssh -v あなたのサーバー true 2>&1 | grep "kex: algorithm"
```

`mlkem768x25519` や `sntrup761x25519` と出ればポスト量子です。`ecdh-sha2-nistp256` なら使えていません。接続せずにクライアントが提示する順番だけ見たいときは、こちらです。

```sh
ssh -G あなたのサーバー | grep -i kexalgorithms
```

設定ファイルや include をすべて合成した実効値が出ます。先頭に ecdh-sha2-nistp256 が付いていたら、どこかに `^` の指定が入っています。

## 直し方は 2 通り

どちらも `~/.ssh/config` に書きます。OpenSSH は同じ項目では最初に見つかった値を使い、ユーザー設定はシステム設定より先に読まれます。`/etc` を触らずに上書きでき、OS 更新で消えることもありません。

Sudolabs は、ポスト量子を `^` で先頭に足す書き方です。

```text
KexAlgorithms ^mlkem768x25519-sha256,sntrup761x25519-sha512@openssh.com
```

投稿と Bradford さんは、完全なリストを書く方式です。Bradford さんの例はこうです。

```text
KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512,sntrup761x25519-sha512@openssh.com,curve25519-sha256,ecdh-sha2-nistp256
```

sntrup761 が 2 つあるのは、名前が 2 つあるからです。`@openssh.com` が付かないのが新しい名前で、付いているのが旧名です。Bradford さんが調べた Sonoma 14.5 の OpenSSH 9.6 は旧名しか知らず、それでも GitHub とはポスト量子でつながっていました。古い OpenSSH のクライアントにも効くよう、両方を並べているのだと思います。

違いは、将来の更新との付き合い方に出ます。`^` 方式は、残りの既定リストが後ろにそのまま付くので、OpenSSH が新しいアルゴリズムを足せば自動で入ります。完全リスト方式は、何を提示するかを固定できる代わりに、将来の既定値を引き継ぎません。Bradford さんは、大きな更新のあとに見直すよう書いています。末尾の ecdh-sha2-nistp256 は、FIPS 準拠の接続先とつながる互換性のために残してあります。

私は `^` 方式のほうが楽だと思います。直したいのは先頭に割り込んだ ecdh だけで、あとは OpenSSH の既定に任せられるからです。

Linux で、Apple の行の前に `^` 方式の行を置いた設定を試しました。

```sh
cat fixcaret.conf mac.conf > both.conf
ssh -G -F both.conf example.com | grep ^kexalgorithms
```

```
kexalgorithms mlkem768x25519-sha256,sntrup761x25519-sha512@openssh.com,sntrup761x25519-sha512,curve25519-sha256,...,ecdh-sha2-nistp256,...
```

先頭はポスト量子で、ecdh-sha2-nistp256 は既定の位置に戻りました。完全リスト方式も同じ条件で試して、書いたとおりの 5 つだけが出ました。

### Host ブロックより上に書く

`Host` の行より後ろに書いた指定は、そのブロックに一致する接続にしか効きません。Sudolabs は、すべての `Host` ブロックの上、`Include` があればその上に書くよう勧めています。Bradford さんが `Host *` の下に書いているのは、全接続に効かせるためです。

これも試しました。`Host foo` ブロックの中に `^mlkem768x25519-sha256` を書き、そのあとに Apple の行を置いて、`foo` ではない `example.com` を `ssh -G` で調べると、先頭は ecdh-sha2-nistp256 のままでした。

## 影響を受ける Mac は限られる

投稿と Sudolabs は macOS 26 で確認したと書いています。Bradford さんは 4 台を比べていて、結果はこうです。

| 機体 | crypto.conf | GitHub との結果 |
|---|---|---|
| macOS 26.4.1（以前から更新を重ねた機体） | あり（2025 年 8 月付け） | ecdh-sha2-nistp256 |
| Sonoma 14.7.6（Intel、更新済み） | あり（2025 年 5 月付け） | ecdh-sha2-nistp256 |
| Sonoma 14.5（更新せず） | なし | sntrup761x25519-sha512@openssh.com |
| macOS 26.5.2（新規インストール） | なし | sntrup761x25519-sha512 |

さらに Bradford さんは、Sonoma 14.5 の機体を 14.8.7 に更新し、前後を比べています。更新前はポスト量子で、更新後は ecdh-sha2-nistp256 でした。この更新で OpenSSH は 9.6 から 9.9 に上がり、ML-KEM も使えるようになっています。使える機能が増えたのに、結果は逆に悪くなったということです。

Bradford さんは、Sonoma 系の更新は今も crypto.conf を配る一方、macOS 26 は新規インストールには入れず、すでに入っていた機体からも消さない、と読んでいます。ファイルの日付からの推定で、Apple が説明したものではありません。この読みなら Sudolabs の「macOS 26 で確認した」とも矛盾しません。Sudolabs の Mac が以前からの更新を重ねた機体だったかどうかは、記事に書かれていません。

結局、バージョンからは決められないので、`ssh -v` を打つのが確実です。OS を更新したあとも、打ち直したほうがよさそうです。

## サーバー側が対応していなければ変わらない

クライアントを直しても、サーバーがポスト量子に対応していなければ結果は変わりません。OpenSSH 10.1 以降のクライアントは、ポスト量子でない鍵交換が選ばれると[警告を出します](https://www.openssh.com/pq.html)。公式は、その場合まずサーバーを更新するか、サーバーの `KexAlgorithms` がポスト量子を外していないか確認するよう案内しています。GitHub についても Bradford さんは、US リージョンの Enterprise Cloud にはポスト量子の鍵交換がない、と書いています。

また、ここで話しているのは鍵交換だけです。SSH 鍵やホスト鍵の署名は別の話で、この設定では変わりません。

## 出典

- [投稿（X）](https://x.com/sudo_overflow/status/2128369854063521822)
- [Sudolabs: Your Mac Is Quietly Turning Off Post-Quantum SSH](https://sudolabs.nz/blog/macos-ssh-post-quantum-key-exchange-fix)
- [Ronald Bradford: Why My Mac Was Not Using Post-Quantum SSH With GitHub](https://ronaldbradford.com/blog/2026-07-21-macos-github-post-quantum-ssh)
- [OpenSSH: Post-Quantum Cryptography](https://www.openssh.com/pq.html)
