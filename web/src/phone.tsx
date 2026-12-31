// 視聴者のスマホと PC で開く画面
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { EVENT, TIMETABLE } from '../../shared/event';
import { winnerOf, type BallotKind, type Count, type Side, type State, type Winner } from '../../shared/game';
import { submitBallot, type BallotReceipt } from './api';
import type { Liquid, Mode } from './liquid/liquid';
import { LiquidScene } from './liquid-scene';
import { SIDES, TEAM_LETTER, TEAM_NAME, isPractice, prefersCalm } from './room';
import { Shark } from './shark';
import { mixWithOtherAudio, playBell, unlockAudio } from './sound';
import { loadBallot, saveBallot } from './storage';
import { formatClock, secondsUntil, useGame, useTick } from './use-game';
import { usePokes } from './use-pokes';
import './base.css';
import './phone.css';

const HURRY_SECONDS = 10;

const vibrate = (pattern: number | number[]) => navigator.vibrate?.(pattern);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const postToXUrl = (text: string) =>
  `https://x.com/intent/post?${new URLSearchParams({ text: `${text} ${EVENT.hashtag}`, url: location.origin })}`;

function modeOf({ phase, result }: State): Mode {
  switch (phase) {
    case 'predicting':
    case 'voting':
    case 'closing':
      return 'choose';
    case 'upcoming':
    case 'talks':
      return 'talks';
    case 'sealed':
    case 'revealing':
      return 'counting';
    case 'done':
      if (!result) return 'counting';
      return winnerOf(result.vote) === 'draw' ? 'split' : 'win';
  }
}

/** いま登壇している人の番号。いなければ -1 */
function currentTalkAt(now: number): number {
  const jst = new Date(now + 9 * 3_600_000).toISOString();
  if (jst.slice(0, 10) !== EVENT.date) return -1;
  const time = jst.slice(11, 16);
  return TIMETABLE.findIndex(({ at }, i) => time >= at && time < (TIMETABLE[i + 1]?.at ?? EVENT.lastTalkEndsAt));
}

function moveOne(count: Count, from: Side, to: Side): Count {
  if (from === to) return count;
  return { ...count, [from]: Math.max(0, count[from] - 1), [to]: count[to] + 1 };
}

/** 紅白の選択。押した瞬間に見た目を変え、送り終えたら確定する */
function useBallot(state: State, kind: BallotKind) {
  const [sending, setSending] = useState<Side>();
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<BallotReceipt>();
  const saved = loadBallot(state.generation, kind);
  useEffect(() => setError(''), [kind, state.phase]);

  const submit = async (side: Side) => {
    setError('');
    setSending(side);
    vibrate(30);
    const animation = wait(prefersCalm ? 200 : 600);
    try {
      setReceipt(await submitBallot(kind, side));
      await animation;
      saveBallot(state.generation, kind, side);
      vibrate([40, 60, 90]);
    } catch (e) {
      setError((e as Error).message);
    }
    setSending(undefined);
  };

  /** 予想の途中経過。人の予想につられないよう、予想した人にだけ見せる */
  const predictionSoFar = (): Count | undefined => {
    if (kind !== 'prediction' || !saved) return undefined;
    // 進行の問い合わせが追いつくまでは、送ったときに返ってきた人数を使う
    const isReceiptNewer = receipt?.prediction && (receipt.now ?? 0) > state.now;
    const count = isReceiptNewer ? receipt.prediction : state.prediction;
    return count && sending ? moveOne(count, saved, sending) : count;
  };

  return { saved, sending, error, submit, predictionSoFar };
}

/** 配信を見るための参加登録 */
const JoinLink = ({ className = '' }: { className?: string }) => (
  <p className={`join ${className}`}>
    配信を見るには
    <br />
    <a target="_blank" rel="noreferrer" href={EVENT.joinUrl}>
      参加登録（無料）
    </a>
  </p>
);

type HalfProps = {
  side: Side;
  kind: BallotKind;
  saved?: Side;
  sending?: Side;
  closed: boolean;
  predicted?: number;
  onPick: (side: Side) => void;
};

function Half({ side, kind, saved, sending, closed, predicted, onPick }: HalfProps) {
  const isVote = kind === 'vote';
  const shown = sending ?? saved;
  const team = TEAM_NAME[side];
  let label = isVote ? `${team}に投票` : `${team}が勝つ`;
  if (shown === side) label = isVote ? '投票しました' : '予想しました';
  else if (shown) label = `${team}に変える`;

  return (
    <div className={`half ${side} ${shown && shown !== side ? 'other' : ''}`}>
      <div className="mark">
        <b>{TEAM_LETTER[side]}</b>
        {predicted !== undefined && (
          <p className="predicted">
            {predicted.toLocaleString()}
            <i>人</i>
          </p>
        )}
      </div>
      <button
        className="pick"
        aria-pressed={saved === side}
        disabled={!!sending || closed}
        onClick={() => onPick(side)}
      >
        {label}
      </button>
      {!isVote && saved === side && !sending && (
        <a
          className="share"
          target="_blank"
          rel="noreferrer"
          href={postToXUrl(`紅白LT合戦、優勝は${team}と予想🦈 大晦日19時に答え合わせ！`)}
        >
          Xに投稿
        </a>
      )}
    </div>
  );
}

function Scene({ state, now }: { state: State; now: number }) {
  const liquid = useRef<Liquid>(null);
  const [talksVisible, setTalksVisible] = useState(false);
  const pokes = usePokes(state);
  const kind: BallotKind = state.phase === 'predicting' ? 'prediction' : 'vote';
  const ballot = useBallot(state, kind);

  const isVote = kind === 'vote';
  const mode = modeOf(state);
  const closed = state.phase === 'closing';
  const secondsLeft = secondsUntil(state.endsAt, now);
  const hurry = state.phase === 'voting' && secondsLeft <= HURRY_SECONDS;
  const winner = state.phase === 'done' && state.result ? winnerOf(state.result.vote) : undefined;
  const picked = mode === 'choose' ? (ballot.sending ?? ballot.saved) : undefined;
  const predicted = ballot.predictionSoFar();

  const pick = (side: Side) => {
    if (mode !== 'choose' || closed || ballot.sending || side === ballot.saved) return;
    liquid.current?.splash(side);
    void ballot.submit(side);
  };
  const poke = () => {
    pokes.poke();
    vibrate(12);
    unlockAudio();
    playBell({ volume: 0.35, minInterval: 0.3, pitch: 3 });
  };
  // 出場者を見ている間に投票が始まったら、投票の画面へ戻す
  useEffect(() => {
    if (isVote && mode === 'choose') liquid.current?.showTalks(false);
  }, [isVote, mode]);

  const className = [
    mode,
    picked && (ballot.sending ? 'is-sending' : `is-${picked}`),
    hurry && 'hurry',
    winner && `done win-${winner}`,
    talksVisible && 'talks-visible',
  ];

  const choices = (
    <>
      <header>
        <h1>{isVote ? '優勝はどっち？' : '勝つのはどっち？'}</h1>
        {isVote ? (
          <p className="time" role="timer">
            {closed ? '締切' : formatClock(secondsLeft)}
          </p>
        ) : (
          <p className="note">優勝は、LTのあとの投票で決まります</p>
        )}
      </header>
      {SIDES.map((side) => (
        <Half
          key={side}
          side={side}
          kind={kind}
          saved={ballot.saved}
          sending={ballot.sending}
          closed={closed}
          predicted={predicted?.[side]}
          onPick={pick}
        />
      ))}
      {!isVote && !ballot.error && <JoinLink />}
      {ballot.error ? (
        <p className="error" role="alert">
          {ballot.error}
        </p>
      ) : (
        <button className="more" aria-expanded={talksVisible} onClick={() => liquid.current?.showTalks(true)}>
          出場者
        </button>
      )}
    </>
  );

  const front = (
    <>
      {mode === 'choose' && choices}
      {mode === 'counting' && <Counting state={state} />}
      {winner && <Outcome state={state} winner={winner} />}
    </>
  );
  const back = (
    <>
      {mode === 'talks' ? (
        <header className="bar">
          <h1>
            {state.phase === 'upcoming'
              ? `予想は${Math.floor(secondsUntil(state.opensAt, now) / 3600)}時間後から`
              : '投票は発表のあと'}
          </h1>
        </header>
      ) : (
        <button className="bar" onClick={() => liquid.current?.showTalks(false)}>
          とじる
        </button>
      )}
      <p className="pokes">
        <span>
          <i className="phrase">みんながサメを</i>
          <i className="phrase">つついた回数</i>
        </span>
        <b>{pokes.total.toLocaleString()}</b>
      </p>
      {state.phase === 'talks' && <JoinLink className="during-talks" />}
    </>
  );

  return (
    <>
      <LiquidScene
        liquidRef={liquid}
        className={className.filter(Boolean).join(' ')}
        look={{ mode, picked, winner, hurry, currentTalk: currentTalkAt(now) }}
        front={front}
        back={back}
        onPick={pick}
        onPoke={poke}
        onTalksToggle={setTalksVisible}
      />
      <ol className="visually-hidden">
        {TIMETABLE.map(({ at, side, name, title }) => (
          <li key={at}>
            {at} {TEAM_NAME[side]} {name} {title}
          </li>
        ))}
      </ol>
    </>
  );
}

function Counting({ state }: { state: State }) {
  const voted = loadBallot(state.generation, 'vote');
  return (
    <>
      <header>
        <h1>{state.phase === 'revealing' ? '配信で発表中' : '集計中'}</h1>
      </header>
      <p className="foot">{voted ? `${TEAM_NAME[voted]}に投票しました` : '結果はこの画面にも出ます'}</p>
    </>
  );
}

/** 予想した人だけに出すおみくじ */
function fortuneOf(predicted: Side | undefined, winner: Winner) {
  if (!predicted) return undefined;
  if (winner === 'draw') return { luck: '大吉', reason: 'どちらの予想も当たり' };
  if (predicted === winner) return { luck: '大吉', reason: '予想が当たりました' };
  return { luck: '末吉', reason: '予想は外れました' };
}

function Outcome({ state, winner }: { state: State; winner: Winner }) {
  const { vote } = state.result!;
  const fortune = fortuneOf(loadBallot(state.generation, 'prediction'), winner);
  const news = winner === 'draw' ? '紅白LT合戦は両組優勝でした🦈' : `紅白LT合戦、優勝は${TEAM_NAME[winner]}でした🦈`;
  const share = fortune ? `${news} わたしの運勢は「${fortune.luck}」` : news;
  return (
    <div className="outcome">
      <h1>
        {winner === 'draw' ? '両組' : TEAM_NAME[winner]}
        <br />
        優勝
      </h1>
      <div className="sun">
        <Shark />
      </div>
      <div className="score">
        {SIDES.map((side) => (
          <span key={side}>
            <i>{TEAM_LETTER[side]}</i>
            {vote[side]}
          </span>
        ))}
      </div>
      {fortune && (
        <p className="fortune">
          <b>{fortune.luck}</b>
          {fortune.reason}
        </p>
      )}
      <a className="share" target="_blank" rel="noreferrer" href={postToXUrl(share)}>
        Xに投稿
      </a>
    </div>
  );
}

function App() {
  const { state, failures, now } = useGame({
    intervalMs: (current) => (!current || (current.endsAt && current.phase !== 'done') ? 2_000 : 3_000),
  });
  useTick(250);
  if (!state) {
    return (
      <main className="boot">
        <Shark />
        {failures > 1 && <p>つながりません。電波の良い所で開き直してください。</p>}
      </main>
    );
  }
  return (
    <>
      <Scene state={state} now={now()} />
      {isPractice && <p className="badge">練習</p>}
      {failures > 2 && (
        <p className="badge offline" role="status">
          つながりにくくなっています
        </p>
      )}
    </>
  );
}

mixWithOtherAudio();
createRoot(document.getElementById('app')!).render(<App />);
