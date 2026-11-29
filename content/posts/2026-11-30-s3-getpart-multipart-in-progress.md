---
title: "S3 のマルチパートアップロード中に、届いたパートから読めるようになった（GetPart API）"
date: 2026-11-30T08:31:30+09:00
slug: "2026-11-30-s3-getpart-multipart-in-progress"
categories: ["新機能"]
tags: ["Amazon S3", "GetPart"]
---
S3 に大きなファイルをマルチパートでアップロードしているとき、これまでは `CompleteMultipartUpload` が終わるまで、上げた中身を読めませんでした。2026-11-29 に出た [GetPart API](https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-s3-supports-reading-parts-multipart-uploads/) は、この待ち時間をなくすものです。AWS は用途として、メディアの取り込み、トランスコード、分析、AI の文字起こしを挙げています。細かい仕様は [User Guide](https://docs.aws.amazon.com/AmazonS3/latest/userguide/download-objects.html#download-object-and-mpu-parts) にあるので、そこまで読みました。

## 何が増えたか

道具は 2 つです。

- `GetPart`: アップロード ID とパート番号を指定してパートを 1 つ読みます。`Range` を付ければパート内のバイト範囲だけ読めます。アップロード中でも完了後でも使えます
- `s3:MultipartUpload:PartUploaded` イベント: パートが読める状態になったことを、S3 Event Notifications か EventBridge で受け取れます

1 パート分の流れはこうです。

```mermaid
sequenceDiagram
    participant U as アップローダー
    participant S as S3
    participant W as 後続の処理
    U->>S: UploadPart
    S-->>W: PartUploaded イベント
    W->>S: GetPart
    S-->>W: パートの中身
```

ガイドによると、パート全体を読むと `200 OK`、`Range` 付きなら `206 Partial Content` と `Content-Range` ヘッダーが返ります。`x-amz-multipart-upload-status` ヘッダーで、アップロードが進行中か完了済みかもわかります。CLI なら次の形です。

```sh
aws s3api get-part --bucket amzn-s3-demo-bucket1 --key folder/my_data --upload-id UploadId --part-number 1 my_downloaded_part
```

REST API では `part` クエリパラメータで GetObject と区別します。CLI と SDK は最新版への更新が要ります。

## 使えない場合

GetObject の `partNumber` で読めるのは完了済みオブジェクトのパートだけで、進行中のものを読むのは GetPart の役目です。そのうえで、GetPart 自体にも条件があります。

- 2026-11-29 00:00 UTC より後に開始したアップロードだけが対象です
- 汎用バケット専用で、ディレクトリバケット、アクセスポイント、Outposts では使えません
- 連番でないパート番号でコンプリートしたアップロードには使えません。その場合は GetObject を使うとガイドにあります

## 資料に書いていなかったこと

ここは私が気になった点で、実際に叩いて確かめたわけではありません。

パートの上書きについて。マルチパートアップロードでは、同じパート番号を再アップロードすると前のものが置き換わると私は理解しています。`PartUploaded` を受けて読み始めたあとで同じ番号が上書きされたらどうなるのか、ガイドには見当たりませんでした。後続の処理が「読んだパートは確定済み」と決め打ちしてよいかは、確認が取れるまで不明です。

イベントの順序と重複について。S3 のイベント通知は順序と重複を保証しない前提で作るのが一般的ですが、この新しいイベントについて個別の記述は見つけられませんでした。上の図は 1 パート分の流れで、複数パートのイベントがこの順に届く保証を示すものではありません。パート番号を鍵にして、同じイベントを 2 回受けても結果が変わらない処理にしておけば、順序や重複の心配は小さくなります。

課金について。GetPart が通常の GET リクエストと同じ料金なのかは、読んだ範囲では書かれていませんでした。

## 出典

- [Amazon S3 now supports reading parts of multipart uploads in progress（AWS, 2026-11-29）](https://aws.amazon.com/about-aws/whats-new/2026/11/amazon-s3-supports-reading-parts-multipart-uploads/)
- [Downloading objects: Downloading a part of an object（Amazon S3 User Guide）](https://docs.aws.amazon.com/AmazonS3/latest/userguide/download-objects.html#download-object-and-mpu-parts)
- [GetPart（Amazon S3 API Reference）](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetPart.html)（User Guide からのリンクのみ確認。ページ本体は読んでいません）
