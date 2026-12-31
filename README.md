# 紅白LT合戦 投票所

紅白LT合戦 投票所は、LT大会の視聴者がスマホで紅組か白組に投票し、配信画面で開票まで見せるWebアプリです。

2026年12月31日（木）の[JAWS-UG東京 紅白LT合戦](https://jawsug.connpass.com/event/413145/)のために作りました。

<img src="web/public/ogp.png" alt="紅白の背景の前で笑うオレンジ色のサメ" width="240">

## 主な機能

- 視聴者はログインなしで、LTの前に勝敗を予想し、LTのあとに投票します。受付中は選び直せます
- 配信画面には、投票ページのQRコード、残り時間、投票した人数が出ます
- 開票では1票を1つの点にして、紅白を同時に数えます。発表が終わるまで、票の内訳は視聴者のスマホに出ません
- LTを待つ間は、画面のサメをつついて遊べます。つついた回数が増えると、配信画面でも鐘が鳴ります
- 練習用の部屋があり、本番の票に触れずに予想から発表まで試せます

## 画面

| 画面 | URL    | 使う人       |
| ---- | ------ | ------------ |
| 投票 | /      | 視聴者       |
| 配信 | /stage | 配信の担当者 |
| 司会 | /host  | 司会者       |

URLの末尾に?r=practiceを付けると、練習用の部屋が開きます。

司会画面は、鍵の付いたURLで1回開くと、そのブラウザが鍵を覚えます。配信画面は、司会画面と同じブラウザで開いてください。鍵が無いと結果を読めず、発表が始まりません。

## 使っている技術

| 部分       | 技術                                             |
| ---------- | ------------------------------------------------ |
| 画面       | React、Vite、TypeScript                          |
| 液体の描画 | WebGL2                                           |
| 音         | Web Audio API                                    |
| API        | AWS Lambda（Node.js）                            |
| データ     | Amazon DynamoDB                                  |
| 配信と保護 | Amazon CloudFront、AWS WAF                       |
| インフラ   | AWS CDK、[cdkd](https://github.com/go-to-k/cdkd) |

## フォルダ構成

| フォルダ | 中身                                         |
| -------- | -------------------------------------------- |
| shared   | イベントの設定と、進行の決まり               |
| web      | 投票・配信・司会の画面                       |
| api      | 票の受付、集計、司会の操作                   |
| infra    | CDKのスタックと、証明書・DNSの設定スクリプト |
| scripts  | 手元で動かすAPI、画面の通し確認、当日の監視  |

## 手元での確認

AWSの環境が無くても、画面とAPIを手元で動かせます。票はメモリに置くので、APIを止めると消えます。

```sh
npm ci
npm run dev:api
```

別のターミナルで画面を起動します。

```sh
npm run dev
```

投票は http://localhost:5199/?r=practice 、配信は http://localhost:5199/stage?r=practice 、司会は http://localhost:5199/host?r=practice#dev で開きます。

テスト・型検査・ビルドは次のコマンドで実行します。

```sh
npm test
npm run typecheck
npm run build
```

## 自分のイベントで使う

日時、出場者、ハッシュタグ、参加登録のURLはshared/event.tsにまとまっています。入っている出場者の名前と題名は架空の見本です。出場者のアイコンを出すときは、画像をweb/publicに置き、そのパスを出場者のiconに書きます。書かなければ、名前の頭文字が出ます。

出場者の画面は、紅白交互の8人で組んでいます。人数を変えるときは、web/src/liquidの並べ方も直してください。

イベント名と説明文は、web/index.html、web/stage.html、web/host.htmlと、web/srcのphone.tsx、stage.tsxに入っています。

票を受け付けてよいかの判定（api/src/ballot-guard.ts）と、回数の上限は見本です。紅白LT合戦の本番では、別の判定と値を使っています。

## セットアップ

AIエージェントに頼むときは、このリポジトリのURLを渡して「これを自分のAWSにデプロイして」と伝えてください。自分で進めるときの手順は次のとおりです。

Route 53で管理している独自ドメイン、Node.js、[uv](https://docs.astral.sh/uv/)が必要です。アプリは東京リージョン、WAFと証明書はバージニア北部に作成されます。

デプロイ前に、次の環境変数を設定します。

| 環境変数           | 内容                                    | 必須   |
| ------------------ | --------------------------------------- | ------ |
| AWS_ACCOUNT_ID     | デプロイ先のAWSアカウントID             | はい   |
| APP_DOMAIN         | 公開するドメイン                        | はい   |
| HOSTED_ZONE_ID     | Route 53のホストゾーンID                | はい   |
| DNS_PROFILE        | Route 53が別アカウントのときのprofile名 | いいえ |
| ALARM_TOPIC_ARN    | アラームを送るSNSトピックのARN          | いいえ |
| VOTERS_PER_NETWORK | 1つの回線から参加できる人数             | いいえ |

1. WAFを作る

   ```sh
   npx cdkd deploy KohakuEdge --full-wait
   ```

2. 証明書と司会用の鍵を作る

   ```sh
   uv run --with boto3 python infra/scripts/setup.py cert
   ```

3. アプリをビルドしてデプロイし、ドメインを向ける

   ```sh
   npm run infra:deploy
   uv run --with boto3 python infra/scripts/setup.py alias
   ```

4. もう一度WAFをデプロイし、サイトが開けないときのアラームを足す

   ```sh
   npx cdkd deploy KohakuEdge --full-wait
   ```

5. 司会画面を開く

   ```sh
   uv run --with boto3 python scripts/host.py practice open
   ```

この手順は、作者の環境で使っているものから固有の設定を環境変数に置き換えたものです。置き換えたあとの手順を、新しいAWSアカウントで通しては確認していません。

当日の進め方、監視のコマンド、受付の判定の変え方は[docs/operations.md](docs/operations.md)にあります。

## ライセンス

コードはApache License 2.0です（[LICENSE](LICENSE)）。Copyright 2026 Minoru Onda.

サメの絵は[JAWS-UGのロゴ](https://github.com/jaws-ug/logo)を加工したもので、[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)が適用されます。商用のイベントで使うときは、絵を差し替えてください。対象の画像は[NOTICE](NOTICE)にあります。
