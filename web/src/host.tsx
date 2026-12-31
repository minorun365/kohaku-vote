// 司会の操作画面。鍵は URL の # の後ろで受け取り、このブラウザに覚えて URL から消す（# の後ろはサーバーへ送られない）
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RULES, formatJst } from '../../shared/event';
import { GRACE_MS, type Phase } from '../../shared/game';
import { ApiError, operateAsHost, type HostAction } from './api';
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
const CONFIRM_MS = 3_000;
const COPIED_MS = 2_000;

function App() {
  const { state, failures, accept, now: getNow } = useGame({ intervalMs: () => 1_500, pollWhileHidden: true });
  useTick(200);
  const [confirming, setConfirming] = useState<HostAction>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [keyRefused, setKeyRefused] = useState(false);
  const [copied, setCopied] = useState(false);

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

  const copyHostUrl = async () => {
    try {
      await navigator.clipboard.writeText(`${location.origin}/host${roomQuery}#${loadHostKey()}`);
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      setError('コピーできませんでした');
    }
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
  const canAddDemo = isPractice && (phase === 'predicting' || phase === 'voting');

  return (
    <main>
      <header>
        <p>{isPractice ? '練習' : '本番'}</p>
        <h1>{PHASE_TITLE[phase]}</h1>
      </header>
      {phase === 'voting' && <p className="clock">{formatClock(secondsUntil(state.endsAt, now))}</p>}
      <p className="people">
        {beforeVote ? '予想した人' : '投票した人'} <b>{beforeVote ? state.predictors : state.voters}</b>人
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
        {/* 本番で押し間違えて票を消さないよう、練習用の部屋にだけ出す */}
        {isPractice && (
          <button disabled={busy} onClick={() => sendOnSecondPress('reset')}>
            {confirming === 'reset' ? 'もう一度押すと票が消えます' : '最初に戻す'}
          </button>
        )}
        <button onClick={copyHostUrl}>{copied ? 'コピーしました' : '司会用URLをコピー'}</button>
        {isPractice ? <a href="/host">本番の司会画面へ</a> : <a href="/host?r=practice">練習へ</a>}
      </nav>
    </main>
  );
}

createRoot(document.getElementById('app')!).render(<App />);
