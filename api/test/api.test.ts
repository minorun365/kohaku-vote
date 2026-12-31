import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RULES } from '../../shared/event.js';
import { GRACE_MS, revealSchedule } from '../../shared/game.js';
import { POKES_PER_DAY, POKES_PER_MINUTE, POKES_PER_REQUEST } from '../src/actions.js';
import { handler, useStore } from '../src/handler.js';
import { networkOf } from '../src/http.js';
import { MemoryStore } from '../src/memory-store.js';

const ORIGIN = 'https://example.test';
const HOST_KEY = 'k'.repeat(24);
const MINUTE = 60_000;
const DAY = 86_400_000;
/** 票の内訳が返事や記録に混ざっていないかを見る */
const SIDE_KEYS = /"(red|white)"/;

/** origin に null を渡すと、Origin ヘッダーを付けない */
type CallOptions = { ip?: string; origin?: string | null };

async function call(path: string, body?: object, { ip = '10.0.0.1', origin = ORIGIN }: CallOptions = {}) {
  const response = (await handler({
    rawPath: path,
    requestContext: { http: { method: body ? 'POST' : 'GET' } },
    headers: { origin: origin ?? undefined, 'cloudfront-viewer-address': `${ip}:5555` },
    queryStringParameters: { r: 'practice' },
    body: body ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  } as never)) as { statusCode: number; body: string };
  return { status: response.statusCode, ...JSON.parse(response.body) };
}

const readState = () => call('/api/state');
const voterId = (n: number) => `voter-${String(n).padStart(12, '0')}`;
const host = (action: string, room = 'practice', key = HOST_KEY) => call('/api/host', { room, action, key });

type BallotOptions = CallOptions & { room?: string };

/** 指定が無ければ、1人ずつ違う回線から送る */
function submit(kind: 'prediction' | 'vote', n: number, side: string, options: BallotOptions = {}) {
  const { room = 'practice', ip = `10.1.0.${n}` } = options;
  return call('/api/ballot', { room, kind, voterId: voterId(n), side }, { ip });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(RULES.main.voteFrom + 10 * MINUTE);
  vi.stubEnv('SITE_URL', ORIGIN);
  vi.stubEnv('HOST_KEY_HASH', createHash('sha256').update(HOST_KEY).digest('hex'));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  useStore(new MemoryStore());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('進行', () => {
  it('予想から発表まで通り、投票の内訳は発表が済むまで出ない', async () => {
    expect((await submit('prediction', 1, 'red')).status).toBe(200);
    expect((await submit('vote', 1, 'red')).status).toBe(409);

    expect((await host('start')).phase).toBe('voting');
    await submit('vote', 1, 'red');
    await submit('vote', 2, 'white');
    await submit('vote', 3, 'white');
    await submit('vote', 1, 'white');
    const voting = await readState();
    expect(voting.voters).toBe(3);
    expect(JSON.stringify(voting)).not.toMatch(SIDE_KEYS);

    vi.advanceTimersByTime(RULES.practice.voteSeconds * 1000 + 5_000);
    expect((await readState()).phase).toBe('closing');
    expect((await submit('vote', 4, 'red')).status).toBe(200);
    expect((await host('reveal')).status).toBe(409);

    vi.advanceTimersByTime(GRACE_MS);
    expect((await submit('vote', 5, 'red')).error).toBe('closed');
    const revealing = await host('reveal');
    expect(revealing.phase).toBe('revealing');
    expect(JSON.stringify(revealing)).not.toMatch(SIDE_KEYS);
    expect((await host('result')).result).toEqual({
      vote: { red: 1, white: 3 },
      prediction: { red: 1, white: 0 },
    });

    vi.advanceTimersByTime(RULES.practice.phoneDelayMs);
    expect((await readState()).result.vote).toEqual({ red: 1, white: 3 });
  });

  it('延長は締め切ったあとでもでき、発表のあとはできない', async () => {
    await host('start');
    vi.advanceTimersByTime(90_000);
    expect((await host('extend')).phase).toBe('voting');
    vi.advanceTimersByTime(80_000);
    await host('reveal');
    expect((await host('extend')).status).toBe(409);
  });

  it('本番は決めた時刻より前に投票を始められない', async () => {
    vi.setSystemTime(RULES.main.voteFrom - 1);
    expect(await host('start', 'main')).toMatchObject({
      status: 409,
      message: '投票は12/31（木）19:35から始められます。',
    });
    vi.setSystemTime(RULES.main.voteFrom);
    expect((await host('start', 'main')).phase).toBe('voting');
    expect((await host('start', 'main')).status).toBe(409);
  });

  it('本番をやり直すと投票だけが消え、予想は残る', async () => {
    vi.setSystemTime(RULES.main.predictTo - MINUTE);
    await submit('prediction', 1, 'red', { room: 'main' });
    vi.setSystemTime(RULES.main.voteFrom);
    await host('start', 'main');
    await submit('vote', 1, 'red', { room: 'main' });
    expect(await host('reset', 'main')).toMatchObject({ phase: 'talks', voters: 0, predictors: 1 });
  });

  it('お試しの票は練習用の部屋にだけ入る', async () => {
    expect((await host('demo')).predictors).toBe(30);
    await host('start', 'main');
    expect((await host('demo', 'main')).status).toBe(409);
  });

  it('進行の保存は連番で比べ、古い画面からの操作を断る', async () => {
    const store = new MemoryStore();
    const stale = await store.getProgress('main');
    expect(await store.saveProgress('main', stale, { ...stale, voteStart: 1, voteEnd: 2 })).toBe(true);
    expect(await store.saveProgress('main', stale, { ...stale, voteStart: 3 })).toBe(false);
    const fresh = await store.getProgress('main');
    expect(await store.saveProgress('main', fresh, { ...fresh, revealAt: 9 })).toBe(true);
  });
});

describe('守り', () => {
  it('司会の鍵・送信元のページ・内容の形を確かめる', async () => {
    expect((await host('start', 'practice', 'wrong')).status).toBe(403);
    expect((await call('/api/ballot', {}, { origin: 'https://evil.test' })).status).toBe(403);
    expect(
      (await call('/api/ballot', { room: 'practice', kind: 'prediction', voterId: 'short', side: 'red' })).status,
    ).toBe(400);
    expect((await submit('prediction', 1, 'blue')).status).toBe(400);
  });

  it('SITE_URL が無いときは、Origin の無い送信も断る', async () => {
    vi.stubEnv('SITE_URL', undefined);
    expect((await call('/api/poke', { count: 1 }, { origin: null })).status).toBe(403);
  });

  it('1つの回線から参加できるのは決めた人数までで、日付が変わっても数え直さない', async () => {
    vi.stubEnv('VOTERS_PER_NETWORK', '3');
    const ip = '9.9.9.9';
    for (let n = 1; n <= 3; n++) expect((await submit('prediction', n, 'red', { ip })).status).toBe(200);
    expect((await submit('prediction', 6, 'red', { ip })).status).toBe(429);
    expect((await submit('prediction', 1, 'white', { ip })).status).toBe(200);
    vi.advanceTimersByTime(2 * DAY);
    expect((await submit('prediction', 7, 'red', { ip })).status).toBe(429);
  });

  it('予想の途中経過だけを出し、投票が始まったら出さない', async () => {
    await submit('prediction', 1, 'red');
    await submit('prediction', 2, 'white');
    expect((await readState()).prediction).toEqual({ red: 1, white: 1 });
    expect((await submit('prediction', 1, 'white')).prediction).toEqual({ red: 0, white: 2 });
    await host('start');
    expect(await submit('vote', 1, 'red')).not.toHaveProperty('prediction');
    expect(JSON.stringify(await readState())).not.toMatch(SIDE_KEYS);
  });

  it('IPv6 は /64 でまとめる', () => {
    expect(networkOf('203.0.113.5:443')).toBe('203.0.113.5');
    expect(networkOf('2001:db8:1:2:aaaa:bbbb:cccc:dddd:443')).toBe('2001:db8:1:2::/64');
    expect(networkOf('2001:db8::1:443')).toBe('2001:db8:0:0::/64');
  });
});

describe('サメをつついた回数', () => {
  const poke = (count: unknown, ip = '6.6.6.6', room = 'practice') => call('/api/poke', { room, count }, { ip });
  const total = async () => (await readState()).pokes;

  it('1つの回線から、1分と1日の上限まで数える', async () => {
    const fullRequests = POKES_PER_MINUTE / POKES_PER_REQUEST;
    for (let i = 0; i < fullRequests; i++) expect((await poke(99_999)).status).toBe(200);
    expect(await poke(1)).toMatchObject({ status: 429, error: 'per_network' });
    expect(await total()).toBe(POKES_PER_MINUTE);
    // ほかの回線は止まらない
    expect((await poke(18, '5.5.5.5')).status).toBe(200);

    for (let minute = 0; minute < 30; minute++) {
      vi.advanceTimersByTime(MINUTE);
      for (let i = 0; i < fullRequests; i++) await poke(POKES_PER_REQUEST);
    }
    expect(await total()).toBe(POKES_PER_DAY + 18);
    // 練習で使い切っても、本番には響かない
    expect((await poke(1, '6.6.6.6', 'main')).status).toBe(200);
    vi.advanceTimersByTime(DAY);
    expect((await poke(1)).status).toBe(200);
  });

  it.each([0, -5, 'x', null])('回数でない値（%s）を断る', async (count) => {
    expect((await poke(count)).status).toBe(400);
  });
});

describe('操作の記録', () => {
  it('票の行に組を書かず、司会の操作と断った送信元を残す', async () => {
    await submit('prediction', 1, 'red');
    await host('start', 'practice', 'wrong');
    await host('start');
    await submit('vote', 1, 'white');
    await readState();

    const lines = vi.mocked(console.log).mock.calls.map(([line]) => String(line));
    const rows = lines.map((line) => JSON.parse(line));
    expect(rows.map((row) => [row.path, row.status, row.action ?? row.kind])).toEqual([
      ['/api/ballot', 200, 'prediction'],
      ['/api/host', 403, 'start'],
      ['/api/host', 200, 'start'],
      ['/api/ballot', 200, 'vote'],
    ]);
    const ballotLines = lines.filter((line) => line.includes('/api/ballot')).join();
    expect(ballotLines).not.toMatch(SIDE_KEYS);
    expect(ballotLines).not.toMatch(/10\.1\.|voter-/);
    expect(rows[1].address).toBe('10.0.0.1');
    expect(lines.join()).not.toContain('wrong');
  });
});

describe('開票の速さ', () => {
  it.each([
    [0, 0],
    [1, 0],
    [3, 3],
    [40, 38],
    [300, 12],
    [900, 899],
  ])('紅%i票・白%i票を26秒以内で数え、時刻は増えていく', (red, white) => {
    const times = revealSchedule({ red, white });
    expect(times).toHaveLength(Math.max(red, white));
    expect(times.at(-1) ?? 0).toBeLessThanOrEqual(26.001);
    expect(times.every((time, i) => i === 0 || time > times[i - 1]!)).toBe(true);
  });
});
