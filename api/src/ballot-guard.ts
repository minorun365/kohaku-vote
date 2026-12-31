// 新しい票を受け付けてよいかの判定。ログインが無いので、回線と端末の組み合わせで1人1票に近づける
import type { BallotKind } from '../../shared/game.js';
import { HttpError } from './http.js';
import type { Store } from './store.js';

export type NewBallot = {
  store: Store;
  kind: BallotKind;
  voterId: string;
  /** 部屋・投票の回・回線ごとに分かれた、数える単位 */
  quotaKey: string;
  /** 端末を見分ける値のハッシュ。送られてこなければ undefined */
  deviceHash?: string;
};

/** 1つの回線から参加できる人数。家族が同じ Wi-Fi を使う分までは通す */
const votersPerNetwork = () => Number(process.env.VOTERS_PER_NETWORK ?? 5);

/** 受け付けないときは HttpError を投げる。選び直しでは呼ばれない */
export async function guardNewBallot({ store, kind, voterId, quotaKey, deviceHash }: NewBallot): Promise<void> {
  // voterId を作り直しても、同じ回線の同じ端末なら断る
  if (deviceHash && !(await store.claimDevice(`${quotaKey}#${deviceHash}`, voterId))) {
    const done = kind === 'vote' ? '投票' : '予想';
    const message = `この端末からは${done}済みです。別の人の端末なら、Wi-Fiを切ってお試しください。`;
    throw new HttpError(429, 'per_device', message);
  }
  if (!(await store.consumeQuota(quotaKey, votersPerNetwork()))) {
    const message = '同じ回線からの参加が多すぎます。Wi-Fiを切って、もう一度お試しください。';
    throw new HttpError(429, 'per_network', message);
  }
}
