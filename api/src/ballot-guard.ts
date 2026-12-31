// 新しい票を受け付けてよいかの判定。ここにあるのは見本で、イベントに合わせて差し替える
import type { BallotKind } from '../../shared/game.js';
import { HttpError } from './http.js';
import type { Store } from './store.js';

export type NewBallot = {
  store: Store;
  kind: BallotKind;
  /** 部屋・投票の回・回線ごとに分かれた、数える単位 */
  quotaKey: string;
};

const votersPerNetwork = () => Number(process.env.VOTERS_PER_NETWORK ?? 10);

/** 受け付けないときは HttpError を投げる。選び直しでは呼ばれない */
export async function guardNewBallot({ store, quotaKey }: NewBallot): Promise<void> {
  if (await store.consumeQuota(quotaKey, votersPerNetwork())) return;
  const message = '同じ回線からの参加が多すぎます。Wi-Fiを切って、もう一度お試しください。';
  throw new HttpError(429, 'per_network', message);
}
