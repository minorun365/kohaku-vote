import { useEffect, useRef, useState } from 'react';
import { formatJstTime } from '../../shared/event';
import { winnerOf, type State } from '../../shared/game';
import type { Look } from './liquid/liquid';
import { clamp, smoothstep } from './liquid/motion';
import { SIDES, TEAM_LETTER, TEAM_NAME } from './room';
import { playTaiko } from './sound';
import { secondsUntil } from './use-game';

const COUNT_UP_MS = 3_600;
/** 数え上げる間に太鼓を打つ回数 */
const COUNT_UP_BEATS = 12;
const COUNTDOWN_SECONDS = 10;
const DAY_SECONDS = 86_400;
const COUNTER_DIGITS = 4;
/** 予想の差を、境目の寄り方へ大きめに写す */
const LEAD_SCALE = 6;
/** サメは、人数の下端と下の文字の間に置く。境目がどちらへ寄っても文字に重ならない */
const DUEL_BELL = { y: 0.64, radius: 125 };

/** 予想の合計。紅白の人数と見分けがつくよう、めくり式にする */
function Counter({ count, flipping }: { count: number; flipping: boolean }) {
  const digits = [...String(count).padStart(COUNTER_DIGITS, '0')];
  const padding = digits.length - String(count).length;
  return (
    <div className="counter">
      <p>みんなの勝敗予想</p>
      <div role="img" aria-label={`${count}人`}>
        {digits.map((digit, i) => (
          <i key={i} className={i < padding ? 'padding' : ''}>
            <span key={digit} className={flipping ? 'flip' : ''}>
              {digit}
            </span>
          </i>
        ))}
      </div>
    </div>
  );
}

type Props = {
  state: State;
  now: number;
  /** 締切の秒読みと締切の瞬間に、鐘の輪を広げる */
  onStrike: (strength: number) => void;
  onLookChange: (look: Look) => void;
};

/** 開会で見せる勝敗予想。数え上げてから今の人数を追い、受付の締切までを数える */
export function PredictionBoard({ state, now, onStrike, onLookChange }: Props) {
  const [openedAt] = useState(now);
  const count = state.prediction ?? { red: 0, white: 0 };
  const total = count.red + count.white;
  const progress = clamp((now - openedAt) / COUNT_UP_MS);
  const eased = smoothstep(progress);
  const countedUp = progress >= 1;
  const secondsLeft = secondsUntil(state.predictionEndsAt, now);
  const closed = secondsLeft <= 0;
  const leader = winnerOf(count);
  const wasClosed = useRef(closed);

  useEffect(() => playTaiko(countedUp ? 1 : 0.35), [Math.floor(progress * COUNT_UP_BEATS)]);
  useEffect(() => {
    const lead = countedUp && total ? clamp(((count.red - count.white) / total) * LEAD_SCALE, -1, 1) : 0;
    onLookChange({ mode: 'duel', redLead: lead, duelBell: DUEL_BELL });
  }, [countedUp, count.red, count.white]);
  useEffect(() => {
    if (closed && !wasClosed.current) onStrike(1.5);
    if (!closed && secondsLeft <= COUNTDOWN_SECONDS) {
      playTaiko(0.9);
      onStrike(0.7);
    }
    wasClosed.current = closed;
  }, [secondsLeft]);

  const renderDeadline = () => {
    if (closed) {
      return (
        <p className="leader">
          <span>予想の受付終了</span>
          <b>{leader === 'draw' ? '互角' : `${TEAM_NAME[leader]}が優勢`}</b>
        </p>
      );
    }
    if (secondsLeft <= COUNTDOWN_SECONDS) return <p className="countdown">{secondsLeft}</p>;
    // 締切がまだ先の日か、締切の無い練習用の部屋では、時刻を出さない
    const label = secondsLeft < DAY_SECONDS ? `${formatJstTime(state.predictionEndsAt!)} 締切` : '予想の受付中';
    return <p className="deadline">{label}</p>;
  };

  return (
    <div className="prediction-board">
      {SIDES.map((side) => (
        <div key={side} className={`team ${side}`}>
          <h2>{TEAM_LETTER[side]}</h2>
          <b>{Math.round(count[side] * eased)}</b>
        </div>
      ))}
      <Counter count={Math.round(total * eased)} flipping={countedUp} />
      {renderDeadline()}
    </div>
  );
}
