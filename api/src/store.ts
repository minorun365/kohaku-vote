import type { BallotKind, Count, Progress, Room, Side } from '../../shared/game.js';

export type Ballot = { voterId: string; side: Side };

export interface Store {
  getProgress(room: Room): Promise<Progress>;
  /** 読んだときから進行が変わっていなければ書く。二重押しと、2台の司会画面の同時操作を防ぐ */
  saveProgress(room: Room, previous: Progress, next: Progress): Promise<boolean>;

  countBallots(room: Room, kind: BallotKind): Promise<Count>;
  hasBallot(room: Room, kind: BallotKind, voterId: string): Promise<boolean>;
  /** 同じ voterId の票があれば上書きする */
  putBallots(room: Room, kind: BallotKind, ballots: Ballot[]): Promise<void>;
  clearBallots(room: Room, kind: BallotKind): Promise<void>;

  getPokes(room: Room): Promise<number>;
  addPokes(room: Room, amount: number): Promise<number>;
  resetPokes(room: Room): Promise<void>;

  /** 回数を足し、上限を超えたら false を返す。windowSeconds を省くと、期間で区切らずに数え続ける */
  consumeQuota(key: string, limit: number, options?: { windowSeconds?: number; amount?: number }): Promise<boolean>;
  /** 端末を、最初に使った voterId のものにする。別の voterId が先に使っていれば false を返す */
  claimDevice(key: string, voterId: string): Promise<boolean>;
}
