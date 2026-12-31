import { useEffect, useRef, useState } from 'react';
import type { State } from '../../shared/game';
import { sendPokes } from './api';

const SEND_INTERVAL_MS = 3_000;

/** サメをつついた回数。押した分をすぐ足して見せ、3秒ごとにまとめて送る */
export function usePokes({ pokes, generation }: State) {
  const [confirmed, setConfirmed] = useState(pokes);
  const [unconfirmed, setUnconfirmed] = useState(0);
  const waiting = useRef(0);

  useEffect(() => setConfirmed((current) => Math.max(current, pokes)), [pokes]);
  useEffect(() => {
    setConfirmed(pokes);
    setUnconfirmed(0);
    waiting.current = 0;
  }, [generation]);

  useEffect(() => {
    const timer = setInterval(async () => {
      const count = waiting.current;
      if (!count) return;
      waiting.current = 0;
      try {
        setConfirmed((await sendPokes(count)).pokes);
      } catch {
        // 数えそこねた分はあきらめる
      }
      setUnconfirmed((current) => Math.max(0, current - count));
    }, SEND_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);

  const poke = () => {
    waiting.current++;
    setUnconfirmed((current) => current + 1);
  };
  return { total: confirmed + unconfirmed, poke };
}
