import type { Room, Side } from '../../shared/game';

export const room: Room = new URLSearchParams(location.search).get('r') === 'practice' ? 'practice' : 'main';
export const isPractice = room === 'practice';
/** 練習用の部屋にいるとき、ほかの画面へのリンクに付ける */
export const roomQuery = isPractice ? '?r=practice' : '';

export const TEAM_NAME: Record<Side, string> = { red: '紅組', white: '白組' };
export const TEAM_LETTER: Record<Side, string> = { red: '紅', white: '白' };
export const SIDES: readonly Side[] = ['red', 'white'];

/** 動きを減らす設定の端末 */
export const prefersCalm = matchMedia('(prefers-reduced-motion: reduce)').matches;
