---
title: "pstack と Superpowers に同じバグ修正を頼むと、進め方はどう変わるか"
date: 2026-12-07T22:05:01+09:00
slug: "2026-12-07-pstack-vs-superpowers-bug-fix"
categories: ["tips"]
tags: ["pstack", "Superpowers"]
---
Superpowers を入れている環境に pstack も足したら、同じことを二重にやらされるのか。それが気になって、両方の公式資料（2026 年 12 月 7 日時点の main ブランチ）を読み比べました。

先に書いておくと、私は両方を同じモデル・同じリポジトリで動かしてはいません。以下の「頼んだらこう進むはず」は資料から組み立てた想定例で、品質・所要時間・トークン消費の優劣は何も言えません。

読んだ結果、バグ修正に限れば手順はかなり近いです。再現して、原因を絞って、直して、検証する。違いは 2 点で、失敗するテストを必須にするか（Superpowers は必須、pstack は安く書けるときだけ）と、人間の承認を挟むか（pstack のバグ修正には承認の手順がない）です。

題材は「CSV エクスポートのジョブが途中で失敗し、リトライすると一部の行が重複する。修正前は再現し、修正後は同じ条件で重複が起きないことを示してほしい」というバグにします。

## 依頼文の書き方

pstack は、Lauren Tan さん（poteto）が Cursor で日常的に使っているスキル集です。Cursor では `/add-plugin pstack` で入り、Claude Code ではコマンド名に接頭辞が付いて `/pstack:poteto-mode` になります。使い方の中心は `/poteto-mode` で、依頼を読んで 22 個のプレイブックから合うものを選び、その手順を todo に写して、各ステップで必要なスキルを呼びます。[pstack の README](https://github.com/cursor/plugins/blob/main/pstack/README.md)

ガイドは、依頼に入れるものとして「目標」「合否が決まる完了条件」「見たい証拠」「すでに知っていること」「本当の制約」を挙げています。やり方と、原因についての自分の仮説は最初は書かないほうがよいそうです。仮説を書くと探索がそこに寄るから、という理由です。[poteto-mode ガイド](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/02-poteto-mode.md) これに沿って書くとこうなります（想定例）。

```text
/poteto-mode CSV エクスポートのジョブが途中で失敗し、リトライすると一部の行が重複する。まず再現して、それから直して検証して。完了条件は、修正前は同じ条件で重複が再現し、修正後は重複が起きないこと。修正前後の総行数と重複行数を見せて。
```

Superpowers には、呼び出し用の入力がありません。README は、スキルが自動で発火するので何も特別なことをしなくてよい、という立場です。[Superpowers の README](https://github.com/obra/superpowers) 普通に頼めば足ります。

```text
CSV エクスポートのジョブが途中で失敗し、リトライすると一部の行が重複します。原因を調べて直してください。修正前に重複が再現すること、修正後に同じ条件で重複しないことを示してください。
```

## pstack の進め方

バグ修正のプレイブックは 6 つの手順で、最初に「自分で再現する」が来ます。デバッグの手引きが「ユーザーに再現してもらう」と言っていても、まず該当する実行面で自分で動かします。ユーザーに頼んでよいのは、その面に届かない具体的な理由があるときだけです。原因は仮説を立てて実行時の証拠で消していき、修正が関数の境界をまたぐなら先に設計を決めます。検証は元の再現と同じ面で行い、別の面での確認や「どちらとも言えない」は合格に数えません。ユニットテストは分岐の挙動を示すだけで、バグがないことの証明ではない、とも書いてあります。[bug-fix プレイブック](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/bug-fix.md)

人間の承認は、このプレイブックに手順としてありません。README の原則にも「人間を待たずに進め、結果を見せてから直してもらう。確認は取り返しのつかない操作だけ」とあります。承認がほしければ、ガイドにあるとおり「レビューしてから進めて」と依頼文に書きます。[pstack の README](https://github.com/cursor/plugins/blob/main/pstack/README.md)

TDD は必須ではありません。`tdd` スキルの説明は、失敗するテストを明示的に頼まれたとき、または安く書ける局所的なテスト先がはっきりあるときに限っています。テストが高くつく、統合テスト寄り、再現手順があいまい、といったときは、スクリプトや手動の再現コマンドなど「いちばん近い実行可能な確認」で代えます。ただしコミットは、失敗する再現が修正より先に履歴に載る並びにします。[tdd スキル](https://github.com/cursor/plugins/blob/main/pstack/skills/tdd/SKILL.md)

CSV の例なら、途中で失敗させてリトライするジョブを実際に動かし、重複を数えるところから始まるはずです。ここから先は私の読みです。README の原則には「クラッシュやリトライを挟んでも同じ終状態に収束させる」と「ガードが修正になるのは、それが扱う状態が正当なときだけ」があるので、出力の後ろで重複を消すより、リトライしても同じ結果になるように直す方向に寄るのではないかと思います。実際にそうなるかは試していません。

## Superpowers の進め方

入口は `using-superpowers` で、当てはまりそうなスキルが 1% でもあれば、質問や調査より先にスキルを呼ぶよう強い口調で書かれています。優先順位の例も明示されていて、「Let's build X」なら brainstorming が先、「Fix this bug」なら systematic-debugging が先です。つまり、機能追加向けの brainstorming → 設計承認 → 計画の流れは、既存バグの修正では入口になりません。[using-superpowers](https://github.com/obra/superpowers/blob/main/skills/using-superpowers/SKILL.md) ただ、修正の中で設計の選択が出たとき（一意キーを足すのか、書き込みを冪等にするのか）に brainstorming が呼ばれるかは、資料から読み取れませんでした。試さないとわからない部分です。

systematic-debugging は 4 段階です。原因調査（エラーを読む、安定して再現する、最近の変更を見る、複数コンポーネントなら境界ごとに入出力をログに出す）、パターン分析、仮説とテスト（仮説は 1 つ、変更は最小）、実装です。実装の段階で「失敗するテストケースを先に作る」ことが必須になり、自動テストが書けなければ使い捨てのスクリプトでもよいとあります。3 回直しても直らなければ、アーキテクチャを疑って人間と相談するまで 4 回目の修正をしません。[systematic-debugging](https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md)

test-driven-development は、バグ修正を「常に」対象にしています。例外は使い捨てのプロトタイプ、生成コード、設定ファイルだけで、それも人間に確認するよう書かれています。テストより先にコードを書いたら、消してやり直します。[test-driven-development](https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md)

完了前は verification-before-completion が受け持ちます。「バグが直った」と言うには元の症状を試して通ること、「回帰テストが効く」と言うには修正を戻すとテストが落ちる（赤→緑の往復）ことを確認する、と表で具体的に書かれています。[verification-before-completion](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md)

## 分かれ目はテストの扱い

```mermaid
flowchart TD
  A["依頼: CSV の重複バグ"] --> B["pstack: 実際に動かして再現"]
  A --> C["Superpowers: 原因調査"]
  B --> D{"安く書けるテストがある?"}
  D -->|"ある"| E["失敗するテストを先に書く"]
  D -->|"ない"| F["スクリプトや手動で再現を代用"]
  C --> G["失敗するテストを必ず先に書く"]
  E --> H["修正"]
  F --> H
  G --> H
  H --> I["pstack: 同じ実行面で再現が消えたか確認"]
  H --> J["Superpowers: 検証コマンドを実行して出力を読む"]
```

この例で差が出るのは、ジョブの途中失敗とリトライを自動テストにするのが重いときです。pstack は再現スクリプトや手動の再現で進められ、Superpowers は少なくとも使い捨てのスクリプトでの再現を先に作ることを求めます。逆に、pstack は再現を実際の実行面でやることを強く求め、それ以外の確認を合格にしません。

## 比較表

| 観点 | pstack | Superpowers |
|---|---|---|
| 入口と手順の決まり方 | `/poteto-mode` を自分で呼ぶ。22 個のプレイブックから 1 つ選び、手順を todo に写す | スキルの説明文に合うとエージェントが自動で呼ぶ。バグなら systematic-debugging、機能なら brainstorming が先 |
| 人間が確認するタイミング | バグ修正のプレイブックに承認の手順はない。要るなら依頼文に書く | 機能の設計文書は承認まで実装しない。バグ修正では、修正が 3 回失敗したときに相談する |
| 作業中に残る成果物 | todo、失敗する再現が先に載るコミット列、PR。計画は既定では作らない | 設計文書（リポジトリ内の `docs/superpowers/specs/`、コミットされる）、実装計画、ワークツリー、レビュー結果 |
| 完了時の検証と示し方 | 同じ実行面で元の再現が通ること。失敗→成功の再現出力をそのまま貼る | 検証コマンドを実行し、出力を読んでから成功を主張する。赤→緑の往復の確認 |
| Cursor / Claude Code / Codex | Cursor と Claude Code は公式。Codex の公式対応は README に見当たらず、コミュニティ移植版がある | 公式の Codex プラグインマーケットプレイス経由で導入できる |

[pstack の README](https://github.com/cursor/plugins/blob/main/pstack/README.md) と [Superpowers の README](https://github.com/obra/superpowers) をもとにした表です。

機能追加になると、成果物の差は広がります。Superpowers の brainstorming は、小さな変更なら短い設計を会話で合意し、規模が大きければ設計文書を書いて、別のサブエージェントに「この文書から計画を立てられるか」を確認させます。承認までは実装しません。[brainstorming](https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md) pstack の README の立場は「最良の仕様はコード。計画は作者の流儀ではなく、必要なら作れるが既定ではない」です。

手動で呼べる道具の持ち方も違います。pstack は `/sharpen`（依頼文を深くしてから送る）、`/in-your-own-words`（目標の言い直しだけをさせる）、`/interrogate`（差分を壊しにかかる）のように、プレイブックの外から単体で呼べるスキルを README に一覧しています。Superpowers も requesting-code-review などを個別に持ちますが、README は標準の進め方を「必須のワークフローで、提案ではない」と書いています。

Codex で pstack を使いたい場合は、移植版を選ぶことになります。[HustleCoding/pstack-codex](https://github.com/HustleCoding/pstack-codex) は Codex 専用で、上流の 0.15.46 に追従すると README にあります。[mdsmithaustin/pstack](https://github.com/mdsmithaustin/pstack) は Claude Code、Codex、Hermes、Grok Build 向けで、上流にないスキルを足しています。どちらも非公式で、バグ修正のプレイブックが上流と同じかどうかは中身を読んでいません。

## 要望が曖昧な機能追加と、設計済みの Issue

要望がまだ曖昧なら、Superpowers の brainstorming が効く場面です。リリースノートによると、最近は「理由をまず聞く」「答えが作るものを変えるときだけ質問する」「選択肢と推奨を示す」方向に調整されています。作者側のブラインド採点では、承認前に実装を始めた会話が 4 件から 0 件になったそうです（私は再現していません）。[Superpowers のリリースノート](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md) pstack にも `/in-your-own-words` や、名前が付けられない要望を専門用語に言い換える `/reframe` がありますが、機能追加のプレイブックは読んでいないので、承認の関門があるかどうかはわかりません。

設計レビュー済みで完了条件も書いてある Issue なら、Superpowers の brainstorming と writing-plans が重複しやすいです。brainstorming は渡された仕様を先に読み、決まったことを聞き直さないと書いていますが、依頼が十分に具体的でも「短い設計を出して承認を求める」ところまでは進みます。レビュー済みの設計をもう一度承認する手間が、そのまま重複です。

pstack なら、Issue の完了条件はガイドの言う「合否が決まる完了条件」にそのまま使えますし、ガイドは Issue や PR、ログへのリンクを依頼文に入れて探索の手間を省くことも勧めています。増える成果物は、失敗する再現が先に載るコミットと PR くらいで、設計文書は増えません。その代わり、設計に疑義があっても聞かずに進むので、「設計は動かさない」という制約は依頼文に書いておくのが安全です。

Issue や設計文書は「何を作るか」の置き場で、どちらのツールも「この依頼をどう進めるか」を決めるものです。実務で効くのは置き場の衝突です。Superpowers は設計文書と計画をリポジトリ内にコミットするので、チームがすでに設計文書の置き場を持っていると二重になります。using-superpowers には、ユーザーの指示（CLAUDE.md、AGENTS.md、直接の依頼）がスキルより優先されるとあるので、置き場や「設計の承認は済んでいるので省く」といった方針は、そこに書いておけます。[using-superpowers](https://github.com/obra/superpowers/blob/main/skills/using-superpowers/SKILL.md) 承認の関門を人間側に残したいなら Superpowers、完了条件を渡して証拠つきで受け取りたいなら pstack、というのが私の整理です。

## 出典

- [pstack README](https://github.com/cursor/plugins/blob/main/pstack/README.md)
- [pstack: poteto-mode ガイド](https://github.com/cursor/plugins/blob/main/pstack/docs/guide/02-poteto-mode.md)
- [pstack: bug-fix プレイブック](https://github.com/cursor/plugins/blob/main/pstack/skills/poteto-mode/playbooks/bug-fix.md)
- [pstack: tdd スキル](https://github.com/cursor/plugins/blob/main/pstack/skills/tdd/SKILL.md)
- [Superpowers 公式リポジトリ](https://github.com/obra/superpowers)
- [Superpowers リリースノート](https://github.com/obra/superpowers/blob/main/RELEASE-NOTES.md)
- [Superpowers: using-superpowers](https://github.com/obra/superpowers/blob/main/skills/using-superpowers/SKILL.md)
- [Superpowers: systematic-debugging](https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md)
- [Superpowers: test-driven-development](https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md)
- [Superpowers: verification-before-completion](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md)
- [Superpowers: brainstorming](https://github.com/obra/superpowers/blob/main/skills/brainstorming/SKILL.md)
- [pstack の Codex 移植版 (HustleCoding)](https://github.com/HustleCoding/pstack-codex)
- [pstack の複数 CLI 向け移植版 (mdsmithaustin)](https://github.com/mdsmithaustin/pstack)
