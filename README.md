# 紅白LT合戦 投票所

LT大会を紅組と白組の対抗戦にして、視聴者の投票で勝敗を決めるWebアプリです。視聴者はスマホから投票し、開票の様子は配信画面に映します。2026年12月31日（木）の[JAWS-UG東京 紅白LT合戦](https://jawsug.connpass.com/event/413145/)のために作りました。

![スマホで勝つ組を予想する画面と、PCで開いた出場者の紹介](docs/images/screenshot.png)

## 主な機能

### 投票画面

視聴者がスマホのブラウザで開く画面です。ログインはいりません。LTが始まる前に勝つ組を予想し、全員の発表が終わったら投票します。待ち時間には、画面の真ん中にいるサメをつついて遊べます。

### 配信画面

投票ページのQRコード、残り時間、投票した人数を映します。開会のときは、紅白それぞれの予想の人数と、締切までのカウントダウンを出せます。開票が始まると1票ごとに点が増えていき、最後に優勝した組が出ます。出場者を1人ずつ大きく紹介したり、最後に参加後アンケートのQRコードを出したりすることもできます。

### 司会画面

投票の開始、1分延長、結果発表のボタンがあります。予定どおりに進まないときは、投票を早めに始めたり、予想の締切を延ばしたり、押し間違えた操作を取り消したりできます。視聴者のスマホには、配信での発表が終わってから結果が出ます。

どの画面にも練習用の部屋があり、リハーサルをしても本番の票は変わりません。

## デプロイ

デプロイすると、自分のAWSアカウントに次の構成ができます。アプリは東京リージョン、WAFと証明書はバージニア北部リージョンに作られます。

![AWSの構成図。3つの画面がCloudFrontを通り、S3の画面のファイルと、Lambdaの票の受付につながる](docs/images/architecture.svg)

AIエージェントに次のように頼むと、手順に沿って進めてくれます。

```text
https://github.com/minorun365/kohaku-vote これを自分のAWSにデプロイして
```

### 必要なもの

- AWSアカウントと、CLIから使える認証情報
- Route 53で管理しているドメイン
- Node.jsと[uv](https://docs.astral.sh/uv/)

アクセスが無い月も、AWS WAFの料金が14ドル（約2,300円）ほどかかります。

### 手順

1. リポジトリを取得します。

   ```sh
   git clone https://github.com/minorun365/kohaku-vote.git
   cd kohaku-vote
   npm ci
   ```

2. 自分の環境の値を設定します。

   ```sh
   export AWS_ACCOUNT_ID=123456789012
   export APP_DOMAIN=vote.example.com
   export HOSTED_ZONE_ID=Z0123456789ABC
   ```

3. 上から順に実行します。

   ```sh
   # 初回の準備（AWSアカウントごとに1回）
   npx cdkd bootstrap
   # WAF
   npx cdkd deploy KohakuEdge --full-wait
   # 証明書と、司会画面を開くためのキー
   uv run --with boto3 python infra/scripts/setup.py cert
   # アプリ本体
   npm run infra:deploy
   # ドメインの設定
   uv run --with boto3 python infra/scripts/setup.py alias
   # サイトの障害を知らせるアラーム
   npx cdkd deploy KohakuEdge --full-wait
   ```

4. 練習用の司会画面を開きます。

   ```sh
   uv run --with boto3 python scripts/host.py practice open
   ```

配信画面は、司会画面を開いたのと同じブラウザで、URLの末尾を/stage?r=practiceにして開きます。本番では?r=practiceを外します。

環境変数で設定を渡す形にしてからは、新しいAWSアカウントで最後まで試していません。うまくいかないところがあれば、Issueで教えてください。

## その他

### 自分のイベントに合わせる

日時、出場者、ハッシュタグ、アンケートのURLはshared/event.tsで変えられます。入っている出場者は架空の名前です。

票を受け付ける条件と回数の上限は、紅白LT合戦の本番と同じ値です。1つの回線から参加できるのは5人までなので、会場に集まるイベントでは、[当日の進め方と監視](docs/operations.md)を見ながら人数に合わせて変えてください。

### ドキュメント

- [当日の進め方と監視](docs/operations.md)
- [開発ガイド](docs/development.md)

### ライセンス

コードは[Apache License 2.0](LICENSE)です。

サメの絵は[JAWS-UGのロゴ](https://github.com/jaws-ug/logo)を加工したもので、[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/deed.ja)が適用されます。商用のイベントでは、別の絵に替えてください。
