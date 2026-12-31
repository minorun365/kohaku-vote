// イベントごとに書き換える設定。日時・出場者・案内のリンクはすべてここにある
import type { Room, Side } from './game.js';

const jst = (dateTime: string) => Date.parse(`${dateTime}+09:00`);

export const EVENT = {
  date: '2026-12-31',
  hashtag: '#JAWSUG_Tokyo',
  joinUrl: 'https://jawsug.connpass.com/event/413145/',
  /** 参加後アンケートのURL。優勝が出たあと、配信画面で Enter を押すとQRコードを出す。空ならこの画面は出ない */
  surveyUrl: 'https://example.com/survey',
  /** 最後の LT が終わる時刻。出場者の「登壇中」の表示を消すのに使う */
  lastTalkEndsAt: '19:45',
};

export type RoomRules = {
  predictFrom: number;
  predictTo: number;
  /** これより前は投票を始められない。LT の途中で押し間違えても始まらないようにする */
  voteFrom: number;
  voteSeconds: number;
  /** 発表を始めてから、スマホにも結果を出すまでの時間。配信の演出と遅延が終わるのを待つ */
  phoneDelayMs: number;
};

export const RULES: Record<Room, RoomRules> = {
  main: {
    predictFrom: jst('2026-12-29T12:00:00'),
    predictTo: jst('2026-12-31T19:05:00'),
    voteFrom: jst('2026-12-31T19:35:00'),
    voteSeconds: 240,
    phoneDelayMs: 60_000,
  },
  // 練習用の部屋は、いつでも予想から発表まで試せる
  practice: {
    predictFrom: 0,
    predictTo: Number.MAX_SAFE_INTEGER,
    voteFrom: 0,
    voteSeconds: 60,
    phoneDelayMs: 45_000,
  },
};

export type Talk = {
  at: string;
  side: Side;
  name: string;
  title: string;
  /** web/public に置いた画像のパス。無ければ名前の頭文字を出す */
  icon?: string;
};

// 名前と題名は架空の見本。画面の並びは、紅白交互の8人を前提にしている
export const TIMETABLE: Talk[] = [
  { at: '19:05', side: 'red', name: 'あかね', title: 'はじめてのLambdaで年越しそばを注文する' },
  { at: '19:10', side: 'white', name: 'Yukimi', title: 'CloudWatchで除夜の鐘を数えてみた' },
  { at: '19:15', side: 'red', name: 'もみじ', title: '一年分の写真をS3にしまう' },
  { at: '19:20', side: 'white', name: 'しらたま', title: 'DynamoDBでお年玉帳をつける' },
  { at: '19:25', side: 'red', name: 'Scarlet Camellia', title: '家族を説得して、AWSアカウントを分けるまで' },
  { at: '19:30', side: 'white', name: '大根おろし', title: '消し忘れたリソースよ、さらば...' },
  { at: '19:35', side: 'red', name: 'りんご飴', title: '初日の出をライブ配信する構成' },
  { at: '19:40', side: 'white', name: 'Snowman', title: 'オンプレミス VS クラウド 雪合戦' },
];

/** 「12/31（木）19:35」の形。画面とエラー文の日時を設定から作る */
export function formatJst(time: number): string {
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(time);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('month')}/${part('day')}（${part('weekday')}）${part('hour')}:${part('minute')}`;
}

/** 「19:35」の形 */
export const formatJstTime = (time: number) => formatJst(time).slice(-5);
