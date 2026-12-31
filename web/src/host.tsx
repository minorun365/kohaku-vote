// 司会の操作画面。鍵は URL の # の後ろで受け取り、このブラウザに覚えて URL から消す（# の後ろはサーバーへ送られない）
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RULES, formatJst, formatJstTime } from '../../shared/event';
import { GRACE_MS, type Phase } from '../../shared/game';
import { ApiError, operateAsHost, type HostAction } from './api';
import { recoveryActions, type RecoveryAction } from './recovery-actions';
import { isPractice, room, roomQuery } from './room';
import { Shark } from './shark';
import { loadHostKey, saveHostKey } from './storage';
import { formatClock, secondsUntil, useGame, useTick } from './use-game';
import './base.css';
import './host.css';

if (location.hash.length > 1) {
  saveHostKey(location.hash.slice(1));
  history.replaceState(null, '', location.pathname + location.search);
}

const PHASE_TITLE: Record<Phase, string> = {
  upcoming: '予想の開始前',
  predicting: '予想の受付中',
  talks: 'LTの最中',
  voting: '投票の受付中',
  closing: '遅れて届く票を待っています',
  sealed: '投票を締め切りました',
  revealing: '配信画面で発表中',
  done: '発表が終わりました',
};
const STEPS: { name: string; phases: Phase[] }[] = [
  { name: '予想', phases: ['upcoming', 'predicting'] },
  { name: 'LT', phases: ['talks'] },
  { name: '投票', phases: ['voting'] },
  { name: '集計', phases: ['closing', 'sealed'] },
  { name: '発表', phases: ['revealing', 'done'] },
];
const DAY_MS = 86_400_000;
const CONFIRM_MS = 3_000;
const COPIED_MS = 2_000;

const Steps = ({ phase }: { phase: Phase }) => (
  <ol className="steps">
    {STEPS.map(({ name, phases }) => (
      <li key={name} aria-current={phases.includes(phase) ? 'step' : undefined}>
        {name}
      </li>
    ))}
  </ol>
);

function CopyHostUrl({ onError }: { onError: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/host${roomQuery}#${loadHostKey()}`);
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      onError();
    }
  };
  return (
    <li>
      <p>
        <b>司会用URLをコピー</b>
        <span>別の端末や、ほかの司会にも操作してもらうとき</span>
      </p>
      <button aria-label={copied ? 'コピーしました' : '司会用URLをコピー'} onClick={copy}>
        {copied ? 'コピーしました' : 'コピー'}
      </button>
    </li>
  );
}

type RecoveryProps = {
  actions: RecoveryAction[];
  confirming?: HostAction;
  busy: boolean;
  onPress: (action: HostAction) => void;
  onCopyError: () => void;
};

const Recovery = ({ actions, confirming, busy, onPress, onCopyError }: RecoveryProps) => (
  <details>
    <summary>予定どおりに進まないとき</summary>
    <ul>
      {actions.map(({ action, name, note, danger }) => (
        <li key={action}>
          <p>
            <b>{name}</b>
            <span>{note}</span>
          </p>
          <button
            className={danger ? 'danger' : ''}
            aria-label={confirming === action ? `${name}。もう一度押すと実行します` : name}
            disabled={busy}
            onClick={() => onPress(action)}
          >
            {confirming === action ? 'もう一度押す' : '実行'}
          </button>
        </li>
      ))}
      <CopyHostUrl onError={onCopyError} />
    </ul>
  </details>
);

function App() {
  const { state, failures, accept, now: getNow } = useGame({ intervalMs: () => 1_500, pollWhileHidden: true });
  useTick(200);
  const [confirming, setConfirming] = useState<HostAction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [keyRefused, setKeyRefused] = useState(false);

  const send = async (action: HostAction) => {
    setBusy(true);
    setError('');
    try {
      accept(await operateAsHost(action));
    } catch (e) {
      if (e instanceof ApiError && e.code === 'key') setKeyRefused(true);
      setError((e as Error).message);
    }
    setBusy(false);
    setConfirming(undefined);
  };
  useEffect(() => {
    void send('check');
  }, []);

  /** 取り消せない操作は、続けて2回押したときだけ送る */
  const sendOnSecondPress = (action: HostAction) => {
    if (confirming === action) {
      void send(action);
      return;
    }
    setConfirming(action);
    setTimeout(() => setConfirming((current) => (current === action ? undefined : current)), CONFIRM_MS);
  };

  if (keyRefused) {
    return (
      <main>
        <Shark />
        <h1>司会用のURLから開いてください</h1>
      </main>
    );
  }
  if (!state) return <main>{failures > 1 && <p>つながりません</p>}</main>;

  const { phase } = state;
  const now = getNow();
  const { voteFrom } = RULES[room];
  const beforeVote = phase === 'upcoming' || phase === 'predicting' || phase === 'talks';
  const canExtend = phase === 'voting' || phase === 'closing' || phase === 'sealed';
  const { predictionEndsAt } = state;
  const predictionEndsToday =
    phase === 'predicting' && predictionEndsAt !== undefined && predictionEndsAt - now < DAY_MS;
  const canAddDemo = isPractice && (phase === 'predicting' || phase === 'voting');

  return (
    <main>
      <header>
        <p>{isPractice ? '練習' : '本番'}</p>
        <h1>{PHASE_TITLE[phase]}</h1>
      </header>
      <Steps phase={phase} />
      {phase === 'voting' && <p className="clock">{formatClock(secondsUntil(state.endsAt, now))}</p>}
      <p className="people">
        {beforeVote ? '予想した人' : '投票した人'} <b>{beforeVote ? state.predictors : state.voters}</b>人
        {predictionEndsToday && <small>締切 {formatJstTime(predictionEndsAt)}</small>}
      </p>

      {beforeVote && now < voteFrom && (
        <button className="primary" disabled>
          投票は{formatJst(voteFrom)}から始められます
        </button>
      )}
      {beforeVote && now >= voteFrom && (
        <button className="primary" disabled={busy} onClick={() => sendOnSecondPress('start')}>
          {confirming === 'start' ? 'もう一度押すと始まります' : '投票を始める'}
        </button>
      )}
      {phase === 'closing' && (
        <button className="primary" disabled>
          あと{secondsUntil((state.endsAt ?? now) + GRACE_MS, now)}秒で発表できます
        </button>
      )}
      {phase === 'sealed' && (
        <button className="primary" disabled={busy} onClick={() => sendOnSecondPress('reveal')}>
          {confirming === 'reveal' ? 'もう一度押すと発表します' : '結果を発表する'}
        </button>
      )}
      {canExtend && (
        <button className="secondary" disabled={busy} onClick={() => send('extend')}>
          1分延ばす
        </button>
      )}
      <Recovery
        actions={recoveryActions(state, now)}
        confirming={confirming}
        busy={busy}
        onPress={sendOnSecondPress}
        onCopyError={() => setError('コピーできませんでした')}
      />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <nav>
        <a href={`/stage${roomQuery}`} target="_blank" rel="noreferrer">
          配信画面を開く
        </a>
        {canAddDemo && (
          <button disabled={busy} onClick={() => send('demo')}>
            お試しの票を30人分入れる
          </button>
        )}
        {/* 本番で票を消す操作は、押し間違えないよう「予定どおりに進まないとき」の中に置く */}
        {isPractice && (
          <button disabled={busy} onClick={() => sendOnSecondPress('reset')}>
            {confirming === 'reset' ? 'もう一度押すと票が消えます' : '最初に戻す'}
          </button>
        )}
        {isPractice ? <a href="/host">本番の司会画面へ</a> : <a href="/host?r=practice">練習へ</a>}
      </nav>
    </main>
  );
}

createRoot(document.getElementById('app')!).render(<App />);
