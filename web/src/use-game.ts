import { useEffect, useRef, useState } from 'react';
import type { State } from '../../shared/game';
import { fetchState } from './api';

/** サーバーの時計との差を、1回の更新で縮めてよい量 */
const CLOCK_DRIFT_MS = 5;

type Options = {
  /** 次に進行を取りに行くまでの時間 */
  intervalMs: (state?: State) => number;
  pollWhileHidden?: boolean;
};

/** 進行を数秒おきに取りに行く */
export function useGame({ intervalMs, pollWhileHidden = false }: Options) {
  const [state, setState] = useState<State>();
  const [failures, setFailures] = useState(0);
  const latest = useRef<State>(undefined);
  const clockOffset = useRef(0);

  const accept = (next: State) => {
    const offset = next.now - Date.now();
    // CloudFront が1秒持つぶん遅れた時刻が混ざるので、いちばん進んだ値を使う
    clockOffset.current = latest.current ? Math.max(clockOffset.current - CLOCK_DRIFT_MS, offset) : offset;
    latest.current = next;
    setState(next);
    setFailures(0);
  };

  useEffect(() => {
    let timer = 0;
    let stopped = false;
    let loading = false;

    const poll = async () => {
      clearTimeout(timer);
      if (loading) return;
      loading = true;
      try {
        const next = await fetchState();
        if (!stopped) accept(next);
      } catch {
        if (!stopped) setFailures((count) => count + 1);
      }
      loading = false;
      if (stopped || (document.hidden && !pollWhileHidden)) return;
      // 全員の問い合わせが同じ瞬間に重ならないよう、間隔を前後1割ずらす
      timer = window.setTimeout(poll, intervalMs(latest.current) * (0.9 + Math.random() * 0.2));
    };
    const onVisible = () => {
      if (!document.hidden) void poll();
    };

    void poll();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  /** サーバーの時計に合わせた現在時刻 */
  const now = () => Date.now() + clockOffset.current;
  return { state, failures, accept, now };
}

/** 残り時間の表示のために、一定の間隔で描き直す */
export function useTick(intervalMs: number): void {
  const [, setCount] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setCount((count) => count + 1), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
}

export const secondsUntil = (end: number | undefined, now: number) =>
  Math.max(0, Math.ceil(((end ?? now) - now) / 1000));

export const formatClock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
