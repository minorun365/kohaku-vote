import { useEffect, useRef, useState } from 'react';
import type { State } from '../../shared/game';
import { sendPokes } from './api';

const SEND_INTERVAL_MS = 3_000;

/** サメをつついた回数。押した分をすぐ足して見せる。最初の1回はすぐ送り、続けて押した分は3秒ごとにまとめる */
export function usePokes({ pokes, generation }: State) {
  const [confirmed, setConfirmed] = useState(pokes);
  const [unconfirmed, setUnconfirmed] = useState(0);
  const waiting = useRef(0);
  const timer = useRef<number>(undefined);
  const sentAt = useRef(-Infinity);

  useEffect(() => setConfirmed((current) => Math.max(current, pokes)), [pokes]);
  useEffect(() => {
    setConfirmed(pokes);
    setUnconfirmed(0);
    waiting.current = 0;
  }, [generation]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const send = async () => {
    timer.current = undefined;
    const count = waiting.current;
    if (!count) return;
    sentAt.current = Date.now();
    waiting.current = 0;
    try {
      const { pokes: total } = await sendPokes(count);
      setConfirmed((current) => Math.max(current, total));
    } catch {
      // 数えそこねた分はあきらめる
    }
    setUnconfirmed((current) => Math.max(0, current - count));
  };

  const poke = () => {
    waiting.current++;
    setUnconfirmed((current) => current + 1);
    timer.current ??= window.setTimeout(send, Math.max(0, sentAt.current + SEND_INTERVAL_MS - Date.now()));
  };
  return { total: confirmed + unconfirmed, poke };
}
