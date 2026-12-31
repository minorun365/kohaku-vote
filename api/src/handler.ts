// CloudFront の後ろの Lambda 関数 URL で /api/* を受ける。
//   GET  /api/state?r=main  進行・人数・残り時間
//   POST /api/ballot        予想と投票
//   POST /api/poke          待ち時間の遊び（サメをつついた回数）
//   POST /api/host          司会の操作。司会用の鍵が要る
import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { anonymize, operateAsHost, pokeShark, readState, roomOf, submitBallot } from './actions.js';
import type { AuditFields, Body, Context } from './actions.js';
import { DynamoStore } from './dynamo-store.js';
import { HttpError, badInput, json, networkOf } from './http.js';
import type { Store } from './store.js';

const MAX_BODY_LENGTH = 1_000;

const POST_ROUTES: Record<string, (body: Body, context: Context) => Promise<unknown>> = {
  '/api/ballot': submitBallot,
  '/api/poke': pokeShark,
  '/api/host': operateAsHost,
};

let store: Store = new DynamoStore(process.env.TABLE ?? '');
/** 手元の確認とテストで、保存先を差し替える */
export const useStore = (replacement: Store) => {
  store = replacement;
};

function parseBody(event: LambdaFunctionURLEvent): Body {
  const raw = event.body ?? '';
  const text = event.isBase64Encoded ? Buffer.from(raw, 'base64').toString() : raw;
  if (text.length > MAX_BODY_LENGTH) throw new HttpError(413, 'bad_input', '送る内容が大きすぎます。');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badInput();
  }
  if (!body || typeof body !== 'object') throw badInput();
  return body as Body;
}

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  const { method } = event.requestContext.http;
  const path = event.rawPath;
  const startedAt = Date.now();
  const network = networkOf(event.headers['cloudfront-viewer-address'] ?? '');
  const sourceHash = anonymize(network, 24);
  const audit: AuditFields = {};

  // POST と失敗を1行ずつ残す。票の行には、どちらの組に入れたかを書かない。
  // 送信元は、受け付けたものはハッシュ、断ったものは遮断に使えるよう IP のまま残す
  const writeAudit = (status: number, code: string) => {
    if (method === 'GET' && status < 400) return;
    const refused = status >= 400 && status < 500 && code !== 'closed';
    console.log(
      JSON.stringify({
        audit: 1,
        at: new Date(startedAt).toISOString(),
        method,
        path: path.slice(0, 80),
        status,
        code,
        source: sourceHash,
        address: refused ? network : undefined,
        ms: Date.now() - startedAt,
        ...audit,
      }),
    );
  };

  try {
    if (method === 'GET' && path === '/api/state') {
      return json(200, await readState(store, roomOf(event.queryStringParameters?.r)), 'public, max-age=1');
    }
    const route = method === 'POST' ? POST_ROUTES[path] : undefined;
    if (!route) throw new HttpError(404, 'not_found', '見つかりません。');
    const { origin } = event.headers;
    if (!origin || origin !== process.env.SITE_URL) {
      throw new HttpError(403, 'forbidden', 'このアプリの画面から送ってください。');
    }
    const body = await route(parseBody(event), { store, sourceHash, audit });
    writeAudit(200, 'ok');
    return json(200, body);
  } catch (error) {
    if (error instanceof HttpError) {
      writeAudit(error.status, error.code);
      return json(error.status, { error: error.code, message: error.message });
    }
    audit.detail = String(error).slice(0, 300);
    writeAudit(500, 'error');
    return json(500, { error: 'error', message: 'うまく送れませんでした。もう一度お試しください。' });
  }
}
