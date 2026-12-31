import type { BallotKind, Count, Result, Side, State } from '../../shared/game';
import { room } from './room';
import { loadHostKey, loadVoterId } from './storage';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function post<T>(path: string, body: object): Promise<T> {
  const text = JSON.stringify(body);
  // CloudFront が関数 URL へ署名して渡すため、POST には本文の SHA-256 が要る
  const headers = { 'content-type': 'application/json', 'x-amz-content-sha256': await sha256(text) };
  let response: Response;
  try {
    response = await fetch(path, { method: 'POST', headers, body: text });
  } catch {
    throw new ApiError('network', '通信できませんでした。もう一度押してください。');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(data.error ?? 'error', data.message ?? 'うまく送れませんでした。もう一度押してください。');
  }
  return data as T;
}

export async function fetchState(): Promise<State> {
  const response = await fetch(`/api/state?r=${room}`, { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new ApiError('error', '進行を読めませんでした。');
  return (await response.json()) as State;
}

/** 端末の見分け。シークレットウィンドウで開き直しても変わらない値だけを混ぜ、読めない形にする */
function deviceSignature(): Promise<string> {
  const screenSize = [screen.width, screen.height].sort((a, b) => a - b);
  const { userAgent, language, hardwareConcurrency, maxTouchPoints } = navigator;
  const timezone = new Date().getTimezoneOffset();
  return sha256([userAgent, language, hardwareConcurrency, maxTouchPoints, ...screenSize, timezone].join('|'));
}

export type BallotReceipt = { kind: BallotKind; side: Side; prediction?: Count; now?: number };

export async function submitBallot(kind: BallotKind, side: Side): Promise<BallotReceipt> {
  return post('/api/ballot', { room, kind, side, voterId: loadVoterId(), device: await deviceSignature() });
}

export const sendPokes = (count: number) => post<{ pokes: number }>('/api/poke', { room, count });

export type HostAction =
  | 'check'
  | 'start'
  | 'startNow'
  | 'extend'
  | 'closeVote'
  | 'cancelVote'
  | 'reveal'
  | 'cancelReveal'
  | 'closePrediction'
  | 'extendPrediction'
  | 'reset'
  | 'demo';
export const operateAsHost = (action: HostAction) => post<State>('/api/host', { room, action, key: loadHostKey() });

export type RevealedResult = { result: Result; revealAt: number };
export const fetchResult = () => post<RevealedResult>('/api/host', { room, action: 'result', key: loadHostKey() });
