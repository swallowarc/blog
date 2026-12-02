---
title: "AI Modernization Flow の検証の仕組みと、Java 移行で拾える漏れ・拾えない漏れ"
date: 2026-12-02T09:55:46+09:00
slug: "2026-12-02-ai-modernization-flow-completion-evidence"
categories: ["tips"]
tags: ["AI Modernization Flow", "AWS Transform", "Claude Code"]
---
たとえば、古い Java の注文管理アプリを新しい JDK と Jakarta EE に移したとします。ビルドも注文処理の E2E テストも緑なのに、夜間の請求バッチだけ金額の桁区切りがサーバーのロケール次第で変わる。これは私が考えた架空の例ですが、AI に移行を任せるなら、こういう漏れを誰がどう拾うのかは先に決めておきたいところです。

AWS Samples の [AI Modernization Flow](https://github.com/aws-samples/sample-ai-modernization-flow) は、その決め方をひと揃いにしたサンプルです。この記事では、完了をどんな証拠で判断する作りなのかを中心に読みました。以下の注文管理アプリと夜間バッチも架空の例です。リポジトリのコミット `cb6a13a`（バージョン 0.12.0）を 2026-12-02 に確認しました。リンクはこのコミットに固定しています。

## Method・Playbook・Harness の 3 層

[README](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/README.md) では、既存のビジネスロジックを変えずに技術スタックを更新する移行を対象にしています。仕様書を起こして作り直す類の移行は対象外です（[concepts.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/docs/concepts.md)）。構成は 3 層です。

| 層 | 担うこと | 別のスタックに使うとき |
|---|---|---|
| Method | Phase 0〜4 の進め方、途中で止められる地点 | そのまま使う |
| Playbook | 移行経路ごとの知見と、見落としやすい観点の表 | 新しく書く |
| Harness | エージェントの行動規律、スキル、`verify.sh` の雛形 | そのまま使う |

Playbook は Java、.NET Framework、C（Solaris から Amazon Linux）の 3 本が入っています。他の経路に広げるなら、書くのは Playbook だけです（[for-engineers.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/docs/for-engineers.md)）。

## 調査から完了まで

[flow.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/method/flow.md) のフェーズと終了点は次のとおりです。

```mermaid
flowchart LR
  A["Phase 0a アセスメント"] --> B["Phase 0b 統合と移行方針"]
  B --> C["Phase 1 準備"]
  C --> D["Phase 2 計画"]
  D --> E["Phase 3 実装と検証"]
  E --> F["Phase 4 最終確認"]
  A -.-> X1["終了点1 分析結果"]
  B -.-> X2["終了点2 移行判断の材料"]
  F --> X3["終了点3 移行済みの実装"]
```

| 工程 | 主な成果物 | AI が進める | 人が判断する |
|---|---|---|---|
| 0a | リポジトリ棚卸し、構造分析の結果（HTML）、実行台帳 | 分析の実行と整理 | 分析対象の確定 |
| 0b | 構成と環境差異の整理、観点の選択、移行方針の ADR | 移行先候補と規模の整理 | 移行先スタック（ADR の承認） |
| 1 | baseline、非機能スコープの ADR | 既存テストの確認、依存の調査 | baseline の取り方、非機能の対象と対象外 |
| 2 | work-plan、台帳の行、期待リスト | 計画と検出コマンドの作成 | work-plan の承認 |
| 3 | 実装ツリー、検証記録 | Step ごとの実装と検証 | 機能除外などの停止点（HOLD） |
| 4 | 台帳の未対応ゼロ、独立検証の記録 | 全検出器の再実行 | 完了の確認 |

0a では、構造と技術的負債の分析を AWS Transform custom（ATX）の `AWS/comprehensive-codebase-analysis` で行います。夜間バッチの入口も棚卸しに載ってほしいところですが、ATX は動かしていないので、実際に載るかは分かりません。0b では、Playbook の観点表（見落としやすい箇所の種類と検出コマンドの一覧）から、この案件に該当する観点を選びます。この観点が、あとの台帳の網羅の基準になります。コードの走査件数は分母にしません。移行先スタックの承認は ADR（設計判断の記録）で残します。

アセスメントだけで終える場合、0a の終了時に残るのは分析結果、棚卸し、実行台帳です。0b の終了時には、そこに移行方針の ADR ドラフトと概算規模・リスクが加わります。`install.sh` の実行内容はどちらで止めても同じで、再インストールなしに先へ進めます。

## 何を根拠に「完了」と言うのか

### 指示・スキル・スクリプト

規律は強さの違う 3 つの置き場に分かれています（[harness/README.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/README.md)）。

- 常時読み込む指示: [コア規律](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/core/migration-core.md)。AI が必ず止まって人の判断を仰ぐ条件（HOLD。機能の除外、外部公開 I/F の変更、フェーズの境界など 8 種）と、作業の心得だけを薄く置く
- 必要時に読むスキル: 記録の書き方、ADR、独立検証などの詳細手順
- スクリプト: [verify.sh](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/verify.sh.template) の 8 ゲートと git。散文で書いたルールは AI の自己申告で通ってしまうから、強制したいことはここで検査する、というのが設計原則です

### 夜間バッチはどこに残るか

注文処理の E2E は夜間バッチを通りません。ビルドと E2E が緑でも、バッチ内の `String.format` が JVM の既定ロケールで解決される問題は残ります。Java の Playbook はこれを観点 MP-3（ロケール依存の整形）として持っています（[観点表](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/playbooks/java-modernization/analysis-appendix.md)）。バッチの設定 XML に残った `javax.*` も、同じく MP-1（設定ファイル内の javax 参照）の対象です。

「台帳」は、手を入れる箇所を 1 行 1 観点で並べ、処理区分（対応済、代替実装、対応不要、未対応）を付ける表です。「未対応」がゼロになることが完了条件です。仕組みごとに、拾える漏れは次のとおりです。

| 仕組み | 拾える漏れ | 拾えない漏れ |
|---|---|---|
| 期待リスト | バッチ用の成果物がそもそも作られていない | 成果物の中の直し忘れ |
| 台帳（1 行 1 観点） | MP-3 のような、成果物の中の直し忘れ | 台帳に行がないもの |
| `verify.sh adaptation` | 根拠の無い行、理由の無い「対応不要」、未対応が残っている状態 | 台帳に載っていないもの |
| 検出器の否定テスト | 検出器が 0 件を返しているだけで、実は壊れている | 観点表にない観点 |
| 独立検証（完了宣言の 1 回） | 台帳にない機能の欠落、承認されていない除外 | 観点表に無い観点は、検証者も探しようがない |

独立検証は完了宣言と機能除外のときに 1 回だけ行います。実装時の文脈を渡さない別のコンテキストの AI が反証を試みます（[スキル](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/skills/migration-adversarial-review/SKILL.md)）。

### 手元で `verify.sh` を動かした結果

ATX も AI エージェントも動かしていません。インストールした雛形に、MP-3 の行を手で書いた台帳を置いて、`./verify.sh adaptation` を叩いただけです。work-plan の状態マーカーは、台帳のゲートを本適用にするため、DRAFT から CONFIRMED に書き換えました。

- インストール直後の `./verify.sh` は終了コード 0。ただし末尾は「実質 2 ゲート 9 チェック、未適用 6 ゲート」でした。8 ゲートのうち、計画が確定していないあいだは build・smoke・integration が未適用で、台帳や出所マーカーのゲートも検査対象がなく、実際に検査したのは 2 つだけだったということです。「全ゲート PASS」とだけ読まれないよう、件数を添える作りです
- 夜間バッチの行が「未対応」のとき、ゲートは通ります。件数を表示するだけです
- 全行を「対応済」にして記録を置かないと、独立検証の記録と、MP-1・MP-3 の否定テスト記録がないという 2 件で FAIL します
- 実施日つきの記録を足すと PASS します
- 夜間バッチの行を台帳から消すと、PASS します

最後の結果が示すとおり、ゲートが見るのは台帳の整合性で、台帳が網羅的かどうかは見ません。そこは観点を選ぶ 0b の判断と、独立検証の機能欠落レンズ、それに案件側のテストで補う前提です。

MP-3 の検出コマンドを手元の `String.format("%,.2f", d)` に当てると 1 件ヒットし、`Locale.ROOT` を渡すと 0 件になりました。0 件という結果だけでは、問題が無いのか検出器が壊れているのかは区別できません。わざと問題を仕込んで検出器が反応するか確かめる否定テストは、この区別のためのものだと理解しました。

### テンプレートの範囲と案件側の範囲

テンプレートが見るのは、記録の形式、マーカーの残存（`STUB-`、`DIAG-`）、台帳の整合です。案件側で用意するのは、golden-path E2E や夜間バッチを実際に動かすテスト、検出コマンドとその否定テスト、観点を選ぶ判断です。`verify.sh` の smoke や integration は雛形のままでは動かず、案件ごとに実装します。

## 試すには

構成は、対象ソース、実装ツリー（Phase 3 で作成）、記録リポジトリを並べたワークスペースです。

```sh
cd /path/to/workspace
git clone https://github.com/aws-samples/sample-ai-modernization-flow.git
./sample-ai-modernization-flow/install.sh --project myapp-1.0 --playbook java-modernization --tool claude-code
```

Claude Code ならワークスペースのルートで起動し、対象ソースのパスを渡して「アセスメントを開始します。Phase 0a から始めてください」と指示します。`CLAUDE.md` と `.claude/skills/`、フック設定がワークスペースに置かれました。Kiro は `--tool kiro`（既定は両方）で入れ、`kiro-cli chat --agent migration` で起動します。`--agent migration` を付けないとターン時刻が記録されません。

必要なものは分析の経路で変わります。

| 経路 | 必要なもの |
|---|---|
| ATX で分析 | `atx` CLI、有効な AWS 認証（`aws sts get-caller-identity`）、対応リージョン |
| 既存の分析結果を取り込む | ATX は不要 |
| エージェント直接分析 | `curl`、`git`、`sha256sum` か `shasum` |
| 結果の HTML 化 | `pandoc`、`python3`。図の検証はブラウザが必要 |

私の環境には `atx` がなく、`install.sh` は警告を出して最後まで進みました。手順は [analysis-procedure](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/method/analysis-procedure.md.template)、使い方は [how-to-use.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/docs/how-to-use.md) にあります。

## どんな案件で使う価値があるか

ここからは私の考えです。仕様書が無く、現行コードの振る舞いが仕様になっている案件では、0a と 0b だけで元が取れると思います。この 2 つで止めるのはフロー自身が想定した使い方です。機能の移行漏れが重大な案件では、台帳と完了条件の機械検査が効きます。逆に、小さな更新では 8 ゲートと記録を保つ手間が見合わないでしょう。

全体を入れるかどうかの材料は 3 つです。自分の移行経路に近い Playbook があること。HOLD で人が止まる運用に付き合えること。既存のテスト資産があること。Java の Playbook の実施例は「フロー適用前の実施」と書かれており、このフローで完遂した実績は、私が読んだ範囲では見つけられませんでした。

台帳と機械検査だけを持ち込むなら、見るのは次の 4 点です。観点表を自前で持つこと。検出コマンドを再実行できる形で残すこと。否定テストを書くこと。完了時に別コンテキストの検証者を置くこと。`adaptation` ゲートは Markdown の表を awk で数えているだけなので、移すのは難しくなさそうです。

## 出典

- [sample-ai-modernization-flow（cb6a13a）](https://github.com/aws-samples/sample-ai-modernization-flow/tree/cb6a13a1830d4d990e45d9c431ed736cd80b837c)
- [ja/README.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/README.md)
- [ja/method/flow.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/method/flow.md)
- [ja/harness/README.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/README.md)
- [ja/harness/verify.sh.template](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/verify.sh.template)
- [ja/docs/how-to-use.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/docs/how-to-use.md)
- [ja/docs/for-engineers.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/docs/for-engineers.md)
- [ja/playbooks/java-modernization/analysis-appendix.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/playbooks/java-modernization/analysis-appendix.md)
- [ja/harness/skills/migration-adversarial-review/SKILL.md](https://github.com/aws-samples/sample-ai-modernization-flow/blob/cb6a13a1830d4d990e45d9c431ed736cd80b837c/ja/harness/skills/migration-adversarial-review/SKILL.md)
