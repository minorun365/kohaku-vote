import * as fs from 'node:fs';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} を設定してください`);
  return value;
}

export const config = {
  account: required('AWS_ACCOUNT_ID'),
  domain: required('APP_DOMAIN'),
  /** アラームの送り先。省くとアラームは作るが、通知は送らない */
  alarmTopicArn: process.env.ALARM_TOPIC_ARN,
  /** 1つの回線から参加できる人数。省くと API の既定値になる */
  votersPerNetwork: process.env.VOTERS_PER_NETWORK,
};

/** WAF が1つの IP から5分間に受ける回数と、API の同時実行の上限。値は見本 */
export const limits = { hostRequests: 100, posts: 2_000, requests: 20_000, concurrency: 50 };

/** 証明書と WAF は us-east-1 にあり、リージョンをまたいで参照できない。infra/scripts/setup.py が書いたファイルで渡す */
export type EdgeOutputs = {
  certificateArn: string;
  webAclArn: string;
  hashSalt: string;
  hostKeyHash: string;
  /** setup.py alias のあとで入る */
  distributionId?: string;
};

/** 公開前に、このファイルに書いた回線だけを通す */
export type AllowOnly = { v4?: string; v6?: string };

function readJson<T>(relativePath: string): T | undefined {
  const file = new URL(relativePath, import.meta.url);
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf-8')) as T) : undefined;
}

export const edgeOutputs = readJson<EdgeOutputs>('../.edge.json');
export const allowOnly = readJson<AllowOnly>('../.allow-only.json');
