// API の操作の中身。HTTP の受け取りと記録は handler.ts が受け持つ
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { RULES, formatJst } from '../../shared/event.js';
import {
  EXTEND_MS,
  PREDICTION_EXTEND_MS,
  openBallot,
  phaseOf,
  type Progress,
  type Room,
  type Side,
  type State,
} from '../../shared/game.js';
import { guardNewBallot } from './ballot-guard.js';
import { HttpError, badInput } from './http.js';
import type { Store } from './store.js';

export type Body = Record<string, unknown>;
/** 操作の記録に足す項目 */
export type AuditFields = Record<string, unknown>;
export type Context = { store: Store; sourceHash: string; audit: AuditFields };

/** 1つの回線から数える、サメをつついた回数 */
export const POKES_PER_MINUTE = 400;
export const POKES_PER_DAY = 3_000;
/** 画面は、続けて押した分を3秒ごとにまとめて送る。1回に数えるのは、人の指で押せる回数まで */
export const POKES_PER_REQUEST = 60;
const DEMO_VOTES = 30;

export const roomOf = (value: unknown): Room => (value === 'practice' ? 'practice' : 'main');

/** 塩を混ぜて、元の値を読めない形にする */
export function anonymize(value: string, length: number): string {
  return createHash('sha256')
    .update(`${process.env.HASH_SALT ?? ''}:${value}`)
    .digest('hex')
    .slice(0, length);
}

export async function readState(store: Store, room: Room): Promise<State> {
  const [progress, vote, prediction, pokes] = await Promise.all([
    store.getProgress(room),
    store.countBallots(room, 'vote'),
    store.countBallots(room, 'prediction'),
    store.getPokes(room),
  ]);
  const now = Date.now();
  const phase = phaseOf(room, progress, now);
  const isBeforeVote = phase === 'predicting' || phase === 'talks';
  return {
    now,
    phase,
    generation: progress.generation,
    voters: vote.red + vote.white,
    predictors: prediction.red + prediction.white,
    pokes,
    opensAt: phase === 'upcoming' ? RULES[room].predictFrom : undefined,
    predictionEndsAt: isBeforeVote ? (progress.predictEnd ?? RULES[room].predictTo) : undefined,
    endsAt: progress.voteEnd,
    revealAt: progress.revealAt,
    prediction: isBeforeVote ? prediction : undefined,
    result: phase === 'done' ? progress.result : undefined,
  };
}

export async function submitBallot(body: Body, { store, sourceHash, audit }: Context) {
  const room = roomOf(body.room);
  const voterId = String(body.voterId ?? '');
  const side = body.side as Side;
  if (!/^[A-Za-z0-9_-]{16,40}$/.test(voterId) || (side !== 'red' && side !== 'white')) throw badInput();

  const progress = await store.getProgress(room);
  const kind = openBallot(phaseOf(room, progress, Date.now()));
  if (!kind || kind !== body.kind) {
    throw new HttpError(409, 'closed', `${body.kind === 'vote' ? '投票' : '予想'}の受付は終わりました。`);
  }

  const changing = await store.hasBallot(room, kind, voterId);
  Object.assign(audit, { room, kind, changing, voter: anonymize(voterId, 16) });
  if (!changing) {
    const quotaKey = `${room}#${kind}#${progress.generation}#${sourceHash}`;
    const device = String(body.device ?? '').slice(0, 64);
    const deviceHash = device ? anonymize(device, 16) : undefined;
    await guardNewBallot({ store, kind, voterId, quotaKey, deviceHash });
  }

  await store.putBallots(room, kind, [{ voterId, side }]);
  // 予想は途中経過を見せるので、入れた直後の人数を返す。投票の内訳は返さない
  if (kind === 'vote') return { kind, side };
  return { kind, side, prediction: await store.countBallots(room, kind), now: Date.now() };
}

export async function pokeShark(body: Body, { store, sourceHash, audit }: Context) {
  const requested = Math.floor(Number(body.count));
  if (!(requested >= 1)) throw badInput();

  const room = roomOf(body.room);
  const amount = Math.min(requested, POKES_PER_REQUEST);
  Object.assign(audit, { room, amount });
  // 速すぎて断った分は、1日の回数に入れない
  const key = `pokes#${room}#${sourceHash}`;
  const allowed =
    (await store.consumeQuota(`${key}#minute`, POKES_PER_MINUTE, { windowSeconds: 60, amount })) &&
    (await store.consumeQuota(`${key}#day`, POKES_PER_DAY, { windowSeconds: 86_400, amount }));
  if (!allowed) throw new HttpError(429, 'per_network', 'サメがおなかいっぱいです。');
  return { pokes: await store.addPokes(room, amount) };
}

function requireHostKey(key: unknown): void {
  const expected = Buffer.from(process.env.HOST_KEY_HASH ?? '', 'hex');
  const actual = createHash('sha256')
    .update(String(key ?? ''))
    .digest();
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new HttpError(403, 'key', '司会用のURLから開き直してください。');
  }
}

type Correction = 'closeVote' | 'cancelVote' | 'cancelReveal' | 'closePrediction' | 'extendPrediction';

/** 予定どおりに進まないときに、締切を動かすか、前の段階へ戻した進行を返す。入った票には触らない */
function correctProgress(action: Correction, room: Room, progress: Progress, now: number): Progress {
  const phase = phaseOf(room, progress, now);
  const refuse = (message: string) => new HttpError(409, 'phase', message);

  switch (action) {
    case 'closeVote':
      if (phase !== 'voting') throw refuse('いまは投票の受付中ではありません。');
      return { ...progress, voteEnd: now };

    case 'cancelVote':
      if (!progress.voteStart || progress.revealAt) throw refuse('いまは投票前に戻せません。');
      return { ...progress, voteStart: undefined, voteEnd: undefined };

    case 'cancelReveal':
      if (!progress.revealAt) throw refuse('まだ発表していません。');
      return { ...progress, revealAt: undefined, result: undefined };

    case 'closePrediction':
      if (phase !== 'predicting') throw refuse('いまは予想の受付中ではありません。');
      return { ...progress, predictEnd: now };

    case 'extendPrediction': {
      if (phase !== 'predicting' && phase !== 'talks') throw refuse('いまは予想の受付を延ばせません。');
      const end = progress.predictEnd ?? RULES[room].predictTo;
      // 練習用の部屋には締切が無いので、押したときから数える
      const from = end === Number.MAX_SAFE_INTEGER ? now : Math.max(now, end);
      return { ...progress, predictEnd: from + PREDICTION_EXTEND_MS };
    }
  }
}

export async function operateAsHost(body: Body, { store, audit }: Context) {
  const room = roomOf(body.room);
  Object.assign(audit, { room, action: String(body.action ?? '').slice(0, 20) });
  requireHostKey(body.key);

  const progress = await store.getProgress(room);
  const now = Date.now();
  const phase = phaseOf(room, progress, now);
  const save = async (next: Progress) => {
    if (!(await store.saveProgress(room, progress, next))) {
      throw new HttpError(409, 'changed', 'ほかの画面で操作されました。');
    }
  };

  switch (body.action) {
    case 'check':
      break;

    // startNow は、早く進んだときに司会が時刻の制限を外して始める。画面では別のボタンにしてある
    case 'start':
    case 'startNow': {
      const { voteFrom, voteSeconds } = RULES[room];
      if (body.action === 'start' && now < voteFrom) {
        throw new HttpError(409, 'early', `投票は${formatJst(voteFrom)}から始められます。`);
      }
      if (progress.voteStart) throw new HttpError(409, 'started', 'もう始まっています。');
      await save({ ...progress, voteStart: now, voteEnd: now + voteSeconds * 1000 });
      break;
    }

    case 'extend':
      if (!progress.voteEnd || progress.revealAt) throw new HttpError(409, 'phase', 'いまは延ばせません。');
      await save({ ...progress, voteEnd: Math.max(now, progress.voteEnd) + EXTEND_MS });
      break;

    case 'closeVote':
    case 'cancelVote':
    case 'cancelReveal':
    case 'closePrediction':
    case 'extendPrediction':
      Object.assign(audit, { before: progress });
      await save(correctProgress(body.action, room, progress, now));
      break;

    case 'reveal': {
      if (phase !== 'sealed') throw new HttpError(409, 'phase', '締め切ってから発表できます。');
      // 数え終わりをここで固定する。このあと票が動くことはない
      const [vote, prediction] = await Promise.all([
        store.countBallots(room, 'vote'),
        store.countBallots(room, 'prediction'),
      ]);
      const result = { vote, prediction };
      await save({ ...progress, revealAt: now, result });
      Object.assign(audit, { result });
      break;
    }

    // 配信画面だけが、スマホより先に結果を読む
    case 'result':
      if (!progress.revealAt) throw new HttpError(409, 'phase', 'まだ発表していません。');
      return { result: progress.result, revealAt: progress.revealAt };

    case 'reset':
      Object.assign(audit, { before: progress, erased: await store.countBallots(room, 'vote') });
      // 本番では、司会が動かした予想の締切も残す
      await save({
        generation: progress.generation + 1,
        predictEnd: room === 'main' ? progress.predictEnd : undefined,
      });
      await store.clearBallots(room, 'vote');
      // 本番の予想は数日かけて集めるので、やり直しても消さない
      if (room === 'practice') {
        await store.clearBallots(room, 'prediction');
        await store.resetPokes(room);
      }
      break;

    // 練習用の部屋にだけ、動作確認の票を入れる。本番では断る
    case 'demo': {
      const kind = openBallot(phase);
      if (room !== 'practice' || !kind) throw new HttpError(409, 'phase', 'いまは入れられません。');
      const redPercent = randomInt(35, 66);
      const ballots = Array.from({ length: DEMO_VOTES }, () => ({
        voterId: `demo-${randomBytes(9).toString('base64url')}`,
        side: randomInt(100) < redPercent ? ('red' as const) : ('white' as const),
      }));
      await store.putBallots(room, kind, ballots);
      break;
    }

    default:
      throw new HttpError(400, 'bad_input', '知らない操作です。');
  }
  return readState(store, room);
}
