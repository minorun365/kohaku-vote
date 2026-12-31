// 配信に映す画面。1920×1080 で組み、窓の大きさに合わせて全体を縮める
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import qrcode from 'qrcode-generator';
import { RULES, TIMETABLE, formatJst } from '../../shared/event';
import type { Phase, State } from '../../shared/game';
import { fetchResult, type RevealedResult } from './api';
import { BallotCount } from './ballot-count';
import type { Liquid, Look } from './liquid/liquid';
import { LiquidScene } from './liquid-scene';
import { isPractice, room, roomQuery } from './room';
import { Shark } from './shark';
import { playBell, playTaiko, startDrumroll, stopDrumroll, unlockAudio } from './sound';
import { formatClock, secondsUntil, useGame, useTick } from './use-game';
import './base.css';
import './stage.css';

const WIDTH = 1920;
const HEIGHT = 1080;
const HURRY_SECONDS = 10;
const RETRY_MS = 2_000;
/** 除夜の鐘にちなみ、つついた回数がこの倍数に届いたら続けて鳴らす */
const BELL_MILESTONE = 108;

const PAGE_URL = `${location.origin}/${roomQuery}`;
const PAGE_LABEL = `${location.host}${roomQuery && `/${roomQuery}`}`;

const isVoting = (phase?: Phase) => phase === 'voting' || phase === 'closing';
const isShowingResult = (phase?: Phase) => phase === 'revealing' || phase === 'done';

function QrCode() {
  const { path, size } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(PAGE_URL);
    qr.make();
    const size = qr.getModuleCount();
    let path = '';
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
    }
    return { path, size };
  }, []);
  return (
    <svg
      className="qr"
      viewBox={`-2 -2 ${size + 4} ${size + 4}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="投票ページのQRコード"
    >
      <path d={path} fill="#070709" />
    </svg>
  );
}

const Join = ({ children }: { children: string }) => (
  <div className="cta">
    <QrCode />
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

/** 出場者を呼び出すキー：↓ か Space で8人を出し入れ、← → で1人ずつ大きく、↑ か Esc で戻す */
function useTalkKeys(liquid: RefObject<Liquid | null>, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let visible = false;
    let focused = -1;

    const show = (index: number) => {
      visible = true;
      focused = index;
      liquid.current?.focusTalk(index);
    };
    const hide = () => {
      visible = false;
      focused = -1;
      liquid.current?.showTalks(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const last = TIMETABLE.length - 1;
      switch (event.key) {
        case 'ArrowRight':
          show(focused === last ? 0 : focused + 1);
          playTaiko(0.6);
          break;
        case 'ArrowLeft':
          show(focused <= 0 ? last : focused - 1);
          playTaiko(0.6);
          break;
        case 'ArrowDown':
        case ' ':
          event.preventDefault();
          if (visible && focused < 0) hide();
          else show(-1);
          break;
        case 'ArrowUp':
        case 'Escape':
          hide();
          break;
      }
    };
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('keydown', onKey);
      liquid.current?.showTalks(false);
    };
  }, [enabled]);
}

/** つついた回数と、予想・投票した人が増えるたびに鐘を鳴らす */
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
    playBell({ volume: isVoting(state.phase) ? 0.3 : 0.5 });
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
  const { state, now } = useGame({
    intervalMs: (current) => (isVoting(current?.phase) || current?.phase === 'sealed' ? 1_000 : 2_000),
    pollWhileHidden: true,
  });
  useTick(100);
  const liquid = useRef<Liquid>(null);
  const scale = useFitScale();
  const [started, setStarted] = useState(false);
  const [countLook, setCountLook] = useState<Look>({ mode: 'duel' });

  const phase = state?.phase;
  const showingResult = isShowingResult(phase);
  const inLobby = phase === 'upcoming' || phase === 'predicting' || phase === 'talks';
  const secondsLeft = secondsUntil(state?.endsAt, now());
  const hurry = phase === 'voting' && secondsLeft <= HURRY_SECONDS;
  const { revealed, error } = useRevealedResult(showingResult, state?.generation);
  useTalkKeys(liquid, inLobby);
  useReactions(liquid, state);

  let look: Look = { mode: 'choose', hurry };
  if (phase === 'sealed' || showingResult) look = { mode: 'split' };
  if (revealed) look = countLook;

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
      return <BallotCount key={revealAt} result={result} startAt={revealAt} now={now} onLookChange={setCountLook} />;
    }
    if (showingResult) return <p>{error}</p>;
    if (phase === 'sealed') return <Sealed voters={state.voters} />;
    if (isVoting(phase)) {
      const onCountdown = () => {
        playTaiko(0.9);
        liquid.current?.strikeBell(0.7);
      };
      return <Voting state={state} secondsLeft={secondsLeft} hurry={hurry} onCountdown={onCountdown} />;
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
          <b>押すと全画面になり、音が出ます</b>
        </button>
      )}
    </div>
  );
}

createRoot(document.getElementById('app')!).render(<App />);
