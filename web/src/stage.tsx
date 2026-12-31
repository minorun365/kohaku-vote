// 配信に映す画面。1920×1080 で組み、窓の大きさに合わせて全体を縮める
import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { createRoot } from 'react-dom/client';
import { RULES, TIMETABLE, formatJst } from '../../shared/event';
import type { Phase, State } from '../../shared/game';
import { fetchResult, type RevealedResult } from './api';
import { BallotCount } from './ballot-count';
import type { Liquid, Look } from './liquid/liquid';
import { LiquidScene } from './liquid-scene';
import { PredictionBoard } from './prediction-board';
import { QrCode } from './qr-code';
import { isPractice, room, roomQuery } from './room';
import { Shark } from './shark';
import { playTaiko, startDrumroll, stopDrumroll, unlockAudio } from './sound';
import { loadHostKey } from './storage';
import { isAutoReloaded, useAutoReload } from './use-auto-reload';
import { formatClock, secondsUntil, useGame, useTick } from './use-game';
import './base.css';
import './stage.css';

const WIDTH = 1920;
const HEIGHT = 1080;
const HURRY_SECONDS = 10;
const RETRY_MS = 2_000;
/** スマホでサメをつついてから音の輪が広がるまでを短くするため、細かく読む */
const POLL_INTERVAL_MS = 500;
/** 除夜の鐘にちなみ、つついた回数がこの倍数に届いたら音の輪を続けて広げる */
const BELL_MILESTONE = 108;

const PAGE_URL = `${location.origin}/${roomQuery}`;
const PAGE_LABEL = `${location.host}${roomQuery && `/${roomQuery}`}`;

const isVoting = (phase?: Phase) => phase === 'voting' || phase === 'closing';
const isShowingResult = (phase?: Phase) => phase === 'revealing' || phase === 'done';

const Join = ({ children }: { children: string }) => (
  <div className="cta">
    <QrCode url={PAGE_URL} label="投票ページのQRコード" />
    <p>{children}</p>
    <small>{PAGE_LABEL}</small>
  </div>
);

const Tally = ({ label, count, className = '' }: { label: string; count: number; className?: string }) => (
  <p className={`tally ${className}`}>
    <span>{label}</span>
    <b>{count.toLocaleString()}</b>
  </p>
);

function Lobby({ state }: { state: State }) {
  let invitation = 'スマホでサメをつつく';
  if (state.phase === 'upcoming') invitation = `勝敗予想は${formatJst(RULES[room].predictFrom)}から`;
  if (state.phase === 'predicting') invitation = '勝敗予想 受付中';
  return (
    <>
      <h1>
        紅白
        <br />
        LT合戦
      </h1>
      <Join>{invitation}</Join>
      <Tally label="みんながサメをつついた回数" count={state.pokes} />
    </>
  );
}

type VotingProps = { state: State; secondsLeft: number; hurry: boolean; onCountdown: () => void };

function Voting({ state, secondsLeft, hurry, onCountdown }: VotingProps) {
  useEffect(() => {
    if (hurry && secondsLeft > 0) onCountdown();
  }, [hurry, secondsLeft]);
  const clock = hurry ? String(secondsLeft) : formatClock(secondsLeft);
  return (
    <div className={`voting ${hurry ? 'hurry' : ''}`}>
      <h2>優勝はどっち？</h2>
      <p className="clock" role="timer">
        {state.phase === 'closing' ? '締切' : clock}
      </p>
      <Join>スマホで投票</Join>
      <Tally label="投票した人" count={state.voters} />
    </div>
  );
}

function Sealed({ voters }: { voters: number }) {
  useEffect(() => {
    startDrumroll();
    return stopDrumroll;
  }, []);
  return (
    <div className="sealed">
      <h1>集計中</h1>
      <p>{voters}票</p>
    </div>
  );
}

/** 窓に収まる倍率 */
function useFitScale(): number {
  const measure = () => Math.min(innerWidth / WIDTH, innerHeight / HEIGHT);
  const [scale, setScale] = useState(measure);
  useEffect(() => {
    const onResize = () => setScale(measure());
    addEventListener('resize', onResize);
    return () => removeEventListener('resize', onResize);
  }, []);
  return scale;
}

/** 待機画面のキー：↓ か Space で8人を出し入れ、← → で1人ずつ大きく、Enter で勝敗予想、↑ か Esc で戻す */
function useLobbyKeys(
  liquid: RefObject<Liquid | null>,
  enabled: boolean,
  setPredictionShown: Dispatch<SetStateAction<boolean>>,
): void {
  useEffect(() => {
    if (!enabled) return;
    const last = TIMETABLE.length - 1;

    const onKey = (event: KeyboardEvent) => {
      const { current } = liquid;
      if (!current || event.repeat) return;
      const { visible, focused } = current.talksView;
      /** 勝敗予想の画面では出場者を出せないので、待機の状態へ戻してから出す */
      const leavePrediction = () => {
        setPredictionShown(false);
        current.setLook({ mode: 'choose' });
      };
      const focus = (index: number) => {
        leavePrediction();
        current.focusTalk(index);
        playTaiko(0.6);
      };
      switch (event.key) {
        case 'Enter':
          event.preventDefault();
          current.showTalks(false);
          setPredictionShown((shown) => !shown);
          break;
        case 'ArrowRight':
          focus(focused === last ? 0 : focused + 1);
          break;
        case 'ArrowLeft':
          focus(focused <= 0 ? last : focused - 1);
          break;
        case 'ArrowDown':
        case ' ':
          event.preventDefault();
          leavePrediction();
          current.showTalks(!visible || focused >= 0);
          break;
        case 'ArrowUp':
        case 'Escape':
          leavePrediction();
          current.showTalks(false);
          break;
      }
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      liquid.current?.showTalks(false);
      setPredictionShown(false);
    };
  }, [enabled]);
}

/** つついた回数と、予想・投票した人が増えるたびに音の輪を広げる。配信の話し声を妨げないよう、鐘の音は鳴らさない */
function useReactions(liquid: RefObject<Liquid | null>, state?: State): void {
  const previous = useRef<State>(undefined);
  const total = state && state.pokes + state.voters + state.predictors;
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!state || !before || before.generation !== state.generation || isShowingResult(state.phase)) return;
    const increase = total! - (before.pokes + before.voters + before.predictors);
    if (increase <= 0) return;

    const milestone = Math.floor(state.pokes / BELL_MILESTONE) > Math.floor(before.pokes / BELL_MILESTONE);
    const { times, strength, interval } = milestone
      ? { times: 5, strength: 1.5, interval: 420 }
      : { times: Math.min(3, increase), strength: 1, interval: 260 };
    for (let i = 0; i < times; i++) setTimeout(() => liquid.current?.strikeBell(strength), i * interval);
  }, [total, state?.generation]);
}

/** 発表が始まったら結果を読む。読めるまで繰り返す */
function useRevealedResult(enabled: boolean, generation?: number) {
  const [revealed, setRevealed] = useState<RevealedResult>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let retry = 0;
    const load = async () => {
      try {
        const next = await fetchResult();
        if (!stopped) setRevealed(next);
      } catch (e) {
        if (stopped) return;
        setError((e as Error).message);
        retry = window.setTimeout(load, RETRY_MS);
      }
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(retry);
      setRevealed(undefined);
      setError('');
    };
  }, [enabled, generation]);
  return { revealed, error };
}

function App() {
  const { state, now } = useGame({ intervalMs: () => POLL_INTERVAL_MS, pollWhileHidden: true });
  useTick(100);
  const liquid = useRef<Liquid>(null);
  const scale = useFitScale();
  const [started, setStarted] = useState(isAutoReloaded);
  const [duelLook, setDuelLook] = useState<Look>({ mode: 'duel' });
  const [predictionShown, setPredictionShown] = useState(false);

  const phase = state?.phase;
  const showingResult = isShowingResult(phase);
  const inLobby = phase === 'upcoming' || phase === 'predicting' || phase === 'talks';
  const secondsLeft = secondsUntil(state?.endsAt, now());
  const hurry = phase === 'voting' && secondsLeft <= HURRY_SECONDS;
  const { revealed, error } = useRevealedResult(showingResult, state?.generation);
  const showingPrediction = predictionShown && (phase === 'predicting' || phase === 'talks');
  useLobbyKeys(liquid, inLobby, setPredictionShown);
  useAutoReload(liquid, { idle: started && inLobby && !predictionShown });
  useReactions(liquid, state);

  let look: Look = { mode: 'choose', hurry };
  if (phase === 'sealed' || showingResult) look = { mode: 'split' };
  if (revealed || showingPrediction) look = duelLook;

  const start = () => {
    unlockAudio();
    playTaiko();
    setStarted(true);
    // 全画面を断られても、窓のまま続ける
    document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  const renderFront = () => {
    if (!state) return null;
    if (revealed) {
      const { result, revealAt } = revealed;
      return <BallotCount key={revealAt} result={result} startAt={revealAt} now={now} onLookChange={setDuelLook} />;
    }
    if (showingResult) return <p>{error}</p>;
    if (phase === 'sealed') return <Sealed voters={state.voters} />;
    const strike = (strength: number) => liquid.current?.strikeBell(strength);
    if (isVoting(phase)) {
      const onCountdown = () => {
        playTaiko(0.9);
        strike(0.7);
      };
      return <Voting state={state} secondsLeft={secondsLeft} hurry={hurry} onCountdown={onCountdown} />;
    }
    if (showingPrediction) {
      return <PredictionBoard state={state} now={now()} onStrike={strike} onLookChange={setDuelLook} />;
    }
    return <Lobby state={state} />;
  };
  const back = state && inLobby && (
    <>
      <p className="page-url">{PAGE_LABEL}</p>
      <Tally className="inline" label="みんながサメをつついた回数" count={state.pokes} />
    </>
  );

  return (
    <div className="frame" style={{ transform: `translate(-50%, -50%) scale(${scale})` }}>
      <LiquidScene sideways liquidRef={liquid} className="" look={look} front={renderFront()} back={back} />
      {isPractice && <p className="badge">練習</p>}
      {!started && (
        <button className="start" onClick={start}>
          <Shark />
          <b>
            {loadHostKey() ? '押すと全画面になり、音が出ます' : '司会画面の「配信画面を開く」から開き直してください'}
          </b>
        </button>
      )}
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<App />);
