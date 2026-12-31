import { useEffect, useRef, type RefObject } from 'react';
import type { Liquid } from './liquid/liquid';
import { unlockAudio } from './sound';

const CHECK_INTERVAL_MS = 15_000;
const STORAGE_KEY = 'kohaku.stage-reload';

/** 読み込み直す直前の画面 */
type Snapshot = { version: string; talksVisible: boolean; focused: number; fullscreen: boolean };

function loadSnapshot(): Snapshot | undefined {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

/** ビルドのたびに変わるファイル名を並べて、版の代わりにする。手元の開発用サーバーでは空になる */
const versionOf = (html: string) => [...new Set(html.match(/assets\/stage-[\w-]+\.(?:js|css)/g))].sort().join();

const currentVersion = versionOf(document.documentElement.outerHTML);
const restored = loadSnapshot();

/** 自動で読み込み直したあとに開いた画面か。そうなら「押すと全画面」の案内を挟まない */
export const isAutoReloaded = restored !== undefined;

/** 全画面を続けたい状態か。読み込み直してからまだ何も押していなければ、前の画面の状態を引き継ぐ */
const wantsFullscreen = () =>
  document.fullscreenElement !== null || (!!restored?.fullscreen && !navigator.userActivation?.hasBeenActive);

/** 配信中に新しい版を公開したら、邪魔にならない画面のときに読み込み直し、見ていた画面へ戻す */
export function useAutoReload(liquid: RefObject<Liquid | null>, { idle }: { idle: boolean }): void {
  const canReload = useRef(false);
  canReload.current = idle;

  const isRestored = useRef(false);
  useEffect(() => {
    if (!idle || isRestored.current) return;
    isRestored.current = true;
    if (restored?.talksVisible) liquid.current?.focusTalk(restored.focused);
  }, [idle]);

  // 全画面と音は、ブラウザの決まりで、次に押されるまで戻せない
  useEffect(() => {
    if (!restored) return;
    const listeners = new AbortController();
    const resume = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key === 'Escape') return;
      listeners.abort();
      unlockAudio();
      if (restored.fullscreen) document.documentElement.requestFullscreen?.().catch(() => undefined);
    };
    const options = { capture: true, signal: listeners.signal };
    addEventListener('keydown', resume, options);
    addEventListener('pointerup', resume, options);
    return () => listeners.abort();
  }, []);

  useEffect(() => {
    if (!currentVersion) return;
    const check = async () => {
      if (!canReload.current) return;
      try {
        const response = await fetch(location.pathname, { cache: 'no-store' });
        const version = response.ok ? versionOf(await response.text()) : '';
        // 同じ版へは1回しか読み込み直さない
        const isNew = version && version !== currentVersion && version !== loadSnapshot()?.version;
        if (!isNew || !canReload.current || !liquid.current) return;
        const { visible, focused } = liquid.current.talksView;
        const snapshot: Snapshot = { version, talksVisible: visible, focused, fullscreen: wantsFullscreen() };
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
        location.reload();
      } catch {
        // つながらないときは次の回に見る
      }
    };
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
}
