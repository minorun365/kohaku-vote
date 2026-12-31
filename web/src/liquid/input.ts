type Drag = { x: number; y: number; dx: number; dy: number; dt: number };

type Handlers = {
  onActivity(): void;
  onDragStart(): void;
  onDrag(drag: Drag): void;
  onDragEnd(startTarget: number, resting: boolean): void;
  onTap(x: number, y: number): void;
  onWheel(deltaY: number): void;
  /** ホイールを1段まわしたと見なすとき */
  onWheelStep(direction: number): void;
  /** 触り始めたときの行き先。離したときに、どちらへ動かしたかを決めるのに使う */
  currentTarget(): number;
};

type Press = {
  id: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  movedAt: number;
  startTarget: number;
  dragging: boolean;
  onControl: boolean;
};

/** ここまでの動きは、押した扱いにする。ボタンの反応を奪わないため */
const DRAG_THRESHOLD = 8;
const RESTING_MS = 90;
const CLICK_GUARD_MS = 60;
const WHEEL_STEP_MS = 420;
const WHEEL_THRESHOLD = 8;

/** 指とマウスの動きを、押した・なぞった・まわしたに分ける */
export class PointerInput {
  private press?: Press;
  private draggedAt = -Infinity;
  private wheelStepAt = -Infinity;

  constructor(
    private readonly root: HTMLElement,
    signal: AbortSignal,
    private readonly handlers: Handlers,
  ) {
    root.addEventListener('pointerdown', this.onDown, { signal });
    root.addEventListener('pointermove', this.onMove, { signal });
    root.addEventListener('pointerup', this.onUp, { signal });
    root.addEventListener('pointercancel', this.onUp, { signal });
    root.addEventListener('click', this.onClick, { capture: true, signal });
    root.addEventListener('wheel', this.onWheel, { passive: false, signal });
  }

  /** 配信画面は全体を拡大縮小しているので、画面の座標を root の中の座標へ直す */
  private locate(event: PointerEvent): { x: number; y: number } {
    const rect = this.root.getBoundingClientRect();
    const scale = this.root.clientWidth / Math.max(1, rect.width);
    return { x: (event.clientX - rect.left) * scale, y: (event.clientY - rect.top) * scale };
  }

  private readonly onDown = (event: PointerEvent): void => {
    if (this.press || event.button !== 0) return;
    const { x, y } = this.locate(event);
    this.press = {
      id: event.pointerId,
      startX: x,
      startY: y,
      x,
      y,
      movedAt: performance.now(),
      startTarget: this.handlers.currentTarget(),
      dragging: false,
      onControl: (event.target as Element).closest('button, a') !== null,
    };
    this.handlers.onActivity();
  };

  private readonly onMove = (event: PointerEvent): void => {
    const { press } = this;
    if (!press || event.pointerId !== press.id) return;
    this.handlers.onActivity();
    const { x, y } = this.locate(event);
    const now = performance.now();
    if (!press.dragging && Math.hypot(x - press.startX, y - press.startY) > DRAG_THRESHOLD) {
      press.dragging = true;
      this.handlers.onDragStart();
      try {
        this.root.setPointerCapture(press.id);
      } catch {
        // もう指が離れている
      }
    }
    if (press.dragging) {
      this.handlers.onDrag({ x, y, dx: x - press.x, dy: y - press.y, dt: (now - press.movedAt) / 1000 });
    }
    Object.assign(press, { x, y, movedAt: now });
  };

  private readonly onUp = (event: PointerEvent): void => {
    const { press } = this;
    if (!press || event.pointerId !== press.id) return;
    this.press = undefined;
    this.handlers.onActivity();
    if (press.dragging) {
      this.draggedAt = performance.now();
      this.handlers.onDragEnd(press.startTarget, this.draggedAt - press.movedAt > RESTING_MS);
    } else if (!press.onControl && event.type !== 'pointercancel') {
      this.handlers.onTap(press.startX, press.startY);
    }
  };

  /** なぞって離した場所がボタンでも、押したことにしない */
  private readonly onClick = (event: MouseEvent): void => {
    if (performance.now() - this.draggedAt >= CLICK_GUARD_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.handlers.onActivity();
    this.handlers.onWheel(event.deltaY);
    const now = performance.now();
    if (now - this.wheelStepAt < WHEEL_STEP_MS || Math.abs(event.deltaY) < WHEEL_THRESHOLD) return;
    this.wheelStepAt = now;
    this.handlers.onWheelStep(event.deltaY);
  };
}
