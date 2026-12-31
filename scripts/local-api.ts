// 手元の画面から呼ぶ API。本番と同じ handler を、票をメモリに置いて動かす。司会用の鍵は「dev」
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';

const PORT = 5198;
Object.assign(process.env, {
  AWS_REGION: 'ap-northeast-1',
  SITE_URL: 'http://localhost:5199',
  HOST_KEY_HASH: createHash('sha256').update('dev').digest('hex'),
});

// 環境変数を決めてから読み込む
const { handler, useStore } = await import('../api/src/handler.js');
const { MemoryStore } = await import('../api/src/memory-store.js');
useStore(new MemoryStore());

type Response = { statusCode: number; headers: Record<string, string>; body: string };

createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const event = {
    rawPath: url.pathname,
    queryStringParameters: Object.fromEntries(url.searchParams),
    headers: { ...request.headers, 'cloudfront-viewer-address': '127.0.0.1:1' },
    requestContext: { http: { method: request.method } },
    body: await text(request),
    isBase64Encoded: false,
  };
  const { statusCode, headers, body } = (await handler(event as never)) as Response;
  response.writeHead(statusCode, { ...headers, 'cache-control': 'no-store' }).end(body);
}).listen(PORT, () => console.log(`API http://localhost:${PORT}`));
