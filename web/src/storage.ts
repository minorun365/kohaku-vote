import type { BallotKind, Side } from '../../shared/game';
import { room } from './room';

// 保存を断るブラウザでも遊べるよう、画面を閉じるまではメモリに覚える
const fallback = new Map<string, string>();

function load(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return fallback.get(key);
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    fallback.set(key, value);
  }
}

const ballotKey = (generation: number, kind: BallotKind) => `kohaku.${room}.${generation}.${kind}`;
export const loadBallot = (generation: number, kind: BallotKind) =>
  load(ballotKey(generation, kind)) as Side | undefined;
export const saveBallot = (generation: number, kind: BallotKind, side: Side) => save(ballotKey(generation, kind), side);

export const loadHostKey = () => load('kohaku.host-key') ?? '';
export const saveHostKey = (key: string) => save('kohaku.host-key', key);

/** このブラウザの投票者 ID。初めて使うときに乱数で作る */
export function loadVoterId(): string {
  const saved = load('kohaku.voter-id');
  if (saved) return saved;
  const created = crypto.randomUUID();
  save('kohaku.voter-id', created);
  return created;
}
