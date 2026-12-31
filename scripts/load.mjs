// 視聴者300人が2秒おきに進行を取りに行く状態を30秒続け、遅さと失敗を数える
//   node scripts/load.mjs <URL>
import { setTimeout as sleep } from 'node:timers/promises';

const VIEWERS = 300;
const INTERVAL_MS = 2_000;
const DURATION_MS = 30_000;

const baseUrl = process.argv[2];
if (!baseUrl) throw new Error('使い方: node scripts/load.mjs <URL>');

const latencies = [];
const statuses = {};
let cacheHits = 0;

async function watch() {
  await sleep(Math.random() * INTERVAL_MS);
  const endsAt = Date.now() + DURATION_MS;
  while (Date.now() < endsAt) {
    const startedAt = performance.now();
    let status = 'failed';
    try {
      const response = await fetch(`${baseUrl}/api/state?r=practice`);
      await response.text();
      status = response.status;
      latencies.push(performance.now() - startedAt);
      if (/hit/i.test(response.headers.get('x-cache') ?? '')) cacheHits++;
    } catch {
      // 失敗として数える
    }
    statuses[status] = (statuses[status] ?? 0) + 1;
    await sleep(INTERVAL_MS);
  }
}

await Promise.all(Array.from({ length: VIEWERS }, watch));
latencies.sort((a, b) => a - b);
const percentile = (ratio) => Math.round(latencies[Math.floor((latencies.length - 1) * ratio)] ?? 0);
console.log({
  statuses,
  cacheHit: `${Math.round((cacheHits / Math.max(1, latencies.length)) * 100)}%`,
  p50: percentile(0.5),
  p95: percentile(0.95),
  max: percentile(1),
});
