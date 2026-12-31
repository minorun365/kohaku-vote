import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { TIMETABLE } from '../../shared/event';
import { Liquid, type LiquidEvents, type Look } from './liquid/liquid';
import { Phrase } from './phrase';
import { prefersCalm } from './room';
import { Shark } from './shark';

const LONG_NAME = 12;

type Props = LiquidEvents & {
  liquidRef: RefObject<Liquid | null>;
  className: string;
  look: Look;
  sideways?: boolean;
  /** 紅白の選択や開票の側に重ねるもの */
  front: ReactNode;
  /** 出場者の側に重ねるもの */
  back: ReactNode;
};

/** 紅白の液体と、その上に重なる出場者・鐘・文字。スマホと配信画面の両方で使う */
export function LiquidScene({ liquidRef, className, look, sideways = false, front, back, ...events }: Props) {
  const root = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bell = useRef<HTMLDivElement>(null);
  const faces = useRef<HTMLDivElement>(null);
  const frontLayer = useRef<HTMLDivElement>(null);
  const backLayer = useRef<HTMLDivElement>(null);
  const talks = useRef<HTMLDivElement[]>([]);
  const latestEvents = useRef(events);
  latestEvents.current = events;

  useEffect(() => {
    const liquid = new Liquid(
      {
        root: root.current!,
        canvas: canvas.current!,
        bell: bell.current!,
        faces: faces.current!,
        talks: talks.current,
        front: frontLayer.current!,
        back: backLayer.current!,
      },
      {
        onPick: (side) => latestEvents.current.onPick?.(side),
        onPoke: () => latestEvents.current.onPoke?.(),
        onTalksToggle: (visible) => latestEvents.current.onTalksToggle?.(visible),
      },
      { calm: prefersCalm, sideways },
    );
    liquidRef.current = liquid;
    return () => liquid.destroy();
  }, []);

  useEffect(() => {
    liquidRef.current?.setLook(look);
  }, [look.mode, look.picked, look.winner, look.hurry, look.currentTalk, look.redLead, look.duelBell]);

  return (
    <main ref={root} className={`scene ${className}`}>
      <canvas ref={canvas} className="liquid" aria-hidden="true" />
      {TIMETABLE.map((talk, i) => (
        <div
          key={talk.at}
          ref={(element) => {
            if (element) talks.current[i] = element;
          }}
          className={`talk ${talk.side}`}
          aria-hidden="true"
        >
          <time>{look.mode === 'talks' && look.currentTalk === i ? '登壇中' : talk.at}</time>
          <b className={talk.name.length > LONG_NAME ? 'long' : ''}>{talk.name}</b>
          <p>
            <Phrase>{talk.title}</Phrase>
          </p>
        </div>
      ))}
      <div ref={faces} className="faces" aria-hidden="true">
        {TIMETABLE.map(({ at, icon, name }) =>
          icon ? <img key={at} src={icon} alt="" draggable={false} /> : <span key={at}>{[...name][0]}</span>,
        )}
      </div>
      <div ref={frontLayer} className="layer">
        {front}
      </div>
      <div ref={backLayer} className="layer">
        {back}
      </div>
      <div ref={bell} className="bell">
        <Shark />
      </div>
    </main>
  );
}
