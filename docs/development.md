# 開発ガイド

## 手元で動かす

AWSの環境が無くても動きます。票はメモリに入るので、APIを止めると消えます。

```sh
npm ci
npm run dev:api
```

別のターミナルで画面を起動します。

```sh
npm run dev
```

| 画面 | URL                                       |
| ---- | ----------------------------------------- |
| 投票 | http://localhost:5199/?r=practice         |
| 配信 | http://localhost:5199/stage?r=practice    |
| 司会 | http://localhost:5199/host?r=practice#dev |

変更したら、テスト、型検査、ビルドを実行します。

```sh
npm test
npm run typecheck
npm run build
```

## 構成

| フォルダ | 中身                       | 技術                        |
| -------- | -------------------------- | --------------------------- |
| web      | 投票・配信・司会の画面     | React、Vite、WebGL2         |
| api      | 票の受付、集計、司会の操作 | AWS Lambda、DynamoDB        |
| infra    | AWSの構成                  | AWS CDK、cdkd               |
| shared   | イベントの設定と進行       | TypeScript                  |
| scripts  | 画面の確認、当日の監視     | Python、TypeScript、Node.js |

デプロイには[cdkd](https://github.com/go-to-k/cdkd)を使います。

## イベントに合わせて変える場所

- 日時、出場者、ハッシュタグ、参加登録のURL：shared/event.ts
- イベント名と説明文：webの3つのHTMLと、web/srcのphone.tsx、stage.tsx
- 出場者のアイコン：画像をweb/publicに置き、そのパスをshared/event.tsのiconに書く

アイコンを指定しない出場者は、名前の頭文字が出ます。出場者の画面は紅白交互の8人に合わせているので、人数を変えるときはweb/src/liquidの配置も直してください。

## 任意の環境変数

| 環境変数           | 内容                                    |
| ------------------ | --------------------------------------- |
| DNS_PROFILE        | Route 53が別アカウントのときのprofile名 |
| ALARM_TOPIC_ARN    | アラームを送るSNSトピックのARN          |
| VOTERS_PER_NETWORK | 1つの回線から参加できる人数             |
