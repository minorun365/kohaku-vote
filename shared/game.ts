// 画面と API の両方が使う型と、進行の決まり。時刻はすべてミリ秒（UTC）で持つ
import { RULES } from './event.js';

export type Side = 'red' | 'white';
/** main は本番、practice は練習用。票も進行も別に持つ */
export type Room = 'main' | 'practice';
export type BallotKind = 'prediction' | 'vote';
export type Count = Record<Side, number>;
export type Winner = Side | 'draw';

export type Phase =
  /** 予想の開始前 */
  | 'upcoming'
  /** 予想の受付中 */
  | 'predicting'
  /** LT の最中 */
  | 'talks'
  /** 投票の受付中 */
  | 'voting'
  /** 締め切ったあと、遅れて届く票を待つ間 */
  | 'closing'
  /** 発表待ち */
  | 'sealed'
  /** 配信で発表中 */
  | 'revealing'
  /** スマホにも結果を出す */
  | 'done';

export type Result = { vote: Count; prediction: Count };

/** 進行の記録。司会の操作でだけ変わる */
export type Progress = {
  /** 「最初に戻す」たびに増え、スマホに残った前の回の選択を無効にする */
  generation: number;
  /** 保存のたびに増える連番。古い画面からの操作を断るのに使う */
  revision?: number;
  /** 司会が予想の締切を動かしたときの時刻。無ければ RULES の時刻で締める */
  predictEnd?: number;
  voteStart?: number;
  voteEnd?: number;
  revealAt?: number;
  result?: Result;
};

/** GET /api/state の返事 */
export type State = {
  now: number;
  phase: Phase;
  generation: number;
  voters: number;
  predictors: number;
  pokes: number;
  opensAt?: number;
  /** 予想の締切。予想の受付中と LT の間だけ入る */
  predictionEndsAt?: number;
  endsAt?: number;
  revealAt?: number;
  /** 予想の内訳。予想の受付中と LT の間だけ入る */
  prediction?: Count;
  /** 投票の結果。発表が済んだあとだけ入る */
  result?: Result;
};

/** 締め切ったあとに、遅れて届く票を受け付ける時間 */
export const GRACE_MS = 15_000;
/** 司会が「1分延ばす」を押したときに延びる時間 */
export const EXTEND_MS = 60_000;
/** 司会が予想の締切を延ばしたときに延びる時間 */
export const PREDICTION_EXTEND_MS = 5 * 60_000;

export function phaseOf(room: Room, progress: Progress, now: number): Phase {
  const rules = RULES[room];
  if (progress.revealAt !== undefined) {
    return now >= progress.revealAt + rules.phoneDelayMs ? 'done' : 'revealing';
  }
  if (progress.voteEnd !== undefined) {
    if (now < progress.voteEnd) return 'voting';
    return now < progress.voteEnd + GRACE_MS ? 'closing' : 'sealed';
  }
  if (now < rules.predictFrom) return 'upcoming';
  return now < (progress.predictEnd ?? rules.predictTo) ? 'predicting' : 'talks';
}

/** いま受け付けている票の種類。どちらも受け付けていなければ undefined */
export function openBallot(phase: Phase): BallotKind | undefined {
  if (phase === 'predicting') return 'prediction';
  if (phase === 'voting' || phase === 'closing') return 'vote';
  return undefined;
}

export function winnerOf(count: Count): Winner {
  if (count.red === count.white) return 'draw';
  return count.red > count.white ? 'red' : 'white';
}

/** 開票でゆっくり数える、最初と最後の票数 */
const SLOW_COUNT = 3;

/** 開票の見せ場かどうか。最初の3票、先に尽きる組の最後、全体の最後の3票が当たる */
export function isSuspenseful(nth: number, count: Count): boolean {
  const more = Math.max(count.red, count.white);
  const less = Math.min(count.red, count.white);
  return nth <= SLOW_COUNT || nth > more - SLOW_COUNT || (nth > less - SLOW_COUNT && nth <= less + 1);
}

/** 開票で n 票目を数える時刻（秒）の一覧。票が多いほど速く数え、全体を limitSeconds 以内に収める */
export function revealSchedule(count: Count, limitSeconds = 26): number[] {
  const weights = Array.from({ length: Math.max(count.red, count.white) }, (_, index) => {
    const nth = index + 1;
    if (nth <= SLOW_COUNT) return 4;
    return isSuspenseful(nth, count) ? 3.5 : 1;
  });
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const secondsPerWeight = Math.min(0.24, limitSeconds / Math.max(1, total));
  let elapsed = 0;
  return weights.map((weight) => (elapsed += weight * secondsPerWeight));
}
