import { useEffect, useRef, useState } from 'react';
import { EVENT } from '../../shared/event';
import {
  isSuspenseful,
  revealSchedule,
  winnerOf,
  type Count,
  type Result,
  type Side,
  type Winner,
} from '../../shared/game';
import type { Look } from './liquid/liquid';
import { QrCode } from './qr-code';
import { SIDES, TEAM_LETTER, TEAM_NAME } from './room';
import { Shark } from './shark';
import { playTaiko, playWoodblock } from './sound';

const WIDTH = 1920;
const HEIGHT = 1080;
/** 数え始めるまでと、数え終わってから勝敗を出すまでの秒数 */
const INTRO_SECONDS = 3.2;
const OUTRO_SECONDS = 1.4;
/** 票の点が落ちてくる秒数と高さ */
const DROP_SECONDS = 0.45;
const DROP_HEIGHT = 260;
const DOT_COLOR: Record<Side, string> = { red: '#fff', white: '#070709' };

/** 点を並べる列の数。両組で同じにし、画面に収まる大きさまで点を小さくする */
function gridFor(most: number) {
  const columns = most <= 60 ? 10 : most <= 160 ? 16 : most <= 400 ? 26 : 40;
  const rows = Math.max(1, Math.ceil(most / columns));
  return { columns, cell: Math.min(48, 600 / columns, 400 / rows) };
}

function drawDots(context: CanvasRenderingContext2D, vote: Count, times: number[], elapsed: number): void {
  const { columns, cell } = gridFor(times.length);
  context.clearRect(0, 0, WIDTH, HEIGHT);
  for (const side of SIDES) {
    context.fillStyle = DOT_COLOR[side];
    for (let i = 0; i < vote[side]; i++) {
      const progress = Math.min(1, (elapsed - times[i]!) / DROP_SECONDS);
      if (progress <= 0) break;
      const fromEdge = ((i % columns) + 0.5) * cell;
      const x = side === 'red' ? 128 + fromEdge : WIDTH - 128 - fromEdge;
      const y = 984 - (Math.floor(i / columns) + 0.5) * cell;
      context.globalAlpha = progress;
      context.beginPath();
      context.arc(x, y - DROP_HEIGHT * (1 - progress) ** 3, cell * 0.34, 0, Math.PI * 2);
      context.fill();
    }
  }
  context.globalAlpha = 1;
}

/** 参加後アンケートの案内 */
const Survey = ({ winner }: { winner: Winner }) => (
  <div className={`survey win-${winner}`}>
    <h1>
      アンケートに
      <br />
      ご協力ください
    </h1>
    <div>
      <QrCode url={EVENT.surveyUrl} label="参加後アンケートのQRコード" />
      <p>{EVENT.surveyUrl.replace(/^https?:\/\//, '')}</p>
    </div>
  </div>
);

/** 優勝が出たあと、Enter でアンケートの案内と行き来する。↑ か Esc でも優勝の画面へ戻る */
function useSurveyKeys(enabled: boolean): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        setVisible((current) => !current);
      }
      if (event.key === 'ArrowUp' || event.key === 'Escape') setVisible(false);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [enabled]);
  return visible;
}

type Props = { result: Result; startAt: number; now: () => number; onLookChange: (look: Look) => void };

/** 開票。1票を点1つとして紅白同時に数え、先に尽きた組の負けになる */
export function BallotCount({ result, startAt, now, onLookChange }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [counted, setCounted] = useState(0);
  const [finished, setFinished] = useState(false);
  const { vote, prediction } = result;
  const most = Math.max(vote.red, vote.white);
  const least = Math.min(vote.red, vote.white);
  const winner = winnerOf(vote);
  const surveyVisible = useSurveyKeys(finished && EVENT.surveyUrl !== '');

  useEffect(() => {
    const context = canvas.current!.getContext('2d')!;
    const times = revealSchedule(vote);
    const finishAt = (times.at(-1) ?? 0) + OUTRO_SECONDS;
    let animation = 0;
    let shown = 0;
    let isOver = false;

    playTaiko(1);
    const draw = () => {
      const elapsed = (now() - startAt) / 1000 - INTRO_SECONDS;
      drawDots(context, vote, times, elapsed);

      let landed = shown;
      while (landed < most && times[landed]! <= elapsed) landed++;
      if (landed !== shown) {
        shown = landed;
        setCounted(landed);
        if (isSuspenseful(landed, vote)) playTaiko(0.8);
        else playWoodblock(landed);
      }
      if (elapsed >= finishAt && !isOver) {
        isOver = true;
        setFinished(true);
      }
      animation = requestAnimationFrame(draw);
    };
    animation = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animation);
  }, []);

  // 同数のうちは境目が動かず、片方が尽きた所から勝った色が押し始める
  useEffect(() => {
    if (finished) {
      onLookChange({ mode: winner === 'draw' ? 'split' : 'win', winner });
      return;
    }
    const isLeading = winner !== 'draw' && counted > least;
    const lead = isLeading ? 0.35 + (0.65 * (counted - least)) / (most - least) : 0;
    onLookChange({ mode: 'duel', redLead: winner === 'red' ? lead : -lead });
  }, [counted, finished]);

  if (surveyVisible) return <Survey winner={winner} />;
  if (finished) {
    return (
      <div className={`banner win-${winner}`}>
        <h1>
          {winner === 'draw' ? '両組' : TEAM_NAME[winner]}
          <br />
          優勝
        </h1>
        <p>
          {SIDES.map((side) => (
            <span key={side}>
              <i>{TEAM_LETTER[side]}</i>
              {vote[side]}
            </span>
          ))}
        </p>
        {prediction.red + prediction.white > 0 && (
          <small>
            事前の予想　紅 {prediction.red}人　白 {prediction.white}人
          </small>
        )}
        {winner !== 'draw' && (
          <div className="sun">
            <Shark />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="ballot-count">
      <canvas ref={canvas} width={WIDTH} height={HEIGHT} />
      {SIDES.map((side) => (
        <div key={side} className={`team ${side} ${counted > vote[side] ? 'out' : ''}`}>
          <h2>{TEAM_LETTER[side]}</h2>
          <b>{Math.min(counted, vote[side])}</b>
        </div>
      ))}
    </div>
  );
}
