// 紅と白の液体。境目の波・ちぎれるしずく・鐘をばねで動かし、1コマずつ描く
import { TIMETABLE } from '../../../shared/event';
import type { Side, Winner } from '../../../shared/game';
import { PointerInput } from './input';
import { Spring, SpringCircle, approach, clamp, lerp, smoothstep } from './motion';
import { createPainter, createWebGlPainter, type Painter } from './painter';
import { Rings } from './rings';
import { DROP_COUNT } from './shader';
import { Wave } from './wave';

export type Mode =
  /** 紅白を選ぶ。上へなぞると出場者が出る */
  | 'choose'
  /** 出場者を出しておく */
  | 'talks'
  /** 集計中に揺れる */
  | 'counting'
  /** 大きく裂けて、奥の黒を見せる */
  | 'split'
  /** 開票で押し合う */
  | 'duel'
  /** 勝った色で満ちる */
  | 'win';

export type Look = {
  mode: Mode;
  picked?: Side;
  winner?: Winner;
  /** 締切の直前。波を大きくする */
  hurry?: boolean;
  /** 登壇中の出場者の番号。少し大きく見せる */
  currentTalk?: number;
  /** duel のとき、紅が押している割合（-1〜1） */
  redLead?: number;
  /** duel のとき、鐘を出す高さ（画面に対する割合）と半径。無ければ鐘を隠す */
  duelBell?: { y: number; radius: number };
};

export type LiquidElements = {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  bell: HTMLElement;
  /** 出場者のアイコンを重ねた枠 */
  faces: HTMLElement;
  /** 出場者の名前と題名。TIMETABLE の順 */
  talks: HTMLElement[];
  /** 紅白の選択の側と、出場者の側の文字 */
  front: HTMLElement;
  back: HTMLElement;
};

export type LiquidEvents = {
  onPick?: (side: Side) => void;
  onPoke?: () => void;
  /** 出場者が見えているかどうかが変わったとき */
  onTalksToggle?: (visible: boolean) => void;
};

export type LiquidOptions = {
  /** 動きを減らす設定の端末 */
  calm: boolean;
  /** 配信画面。紅を左・白を右に置く。false なら紅が上・白が下 */
  sideways: boolean;
};

type Drop = SpringCircle & { textWidth?: number };

/** 1コマの中で使い回す寸法 */
type Layout = {
  /** 出場者の側へ開いた割合 */
  openness: number;
  /** 横長の画面。出場者を4列2段に並べる */
  wide: boolean;
  /** 境目が横切る向きの、画面の長さ */
  crossLength: number;
  redEdge: number;
  whiteEdge: number;
  middle: number;
  slope: number;
  /** 出場者を並べる範囲 */
  talksTop: number;
  talksBottom: number;
  dropRadius: number;
  focusedRadius: number;
  faceRadius: number;
};

const IDLE_AFTER_MS = 4_000;
const IDLE_FRAME_MS = 30;
const NONE = -1;

export class Liquid {
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private insetTop = 0;
  private insetBottom = 0;

  private painter: Painter;
  private look: Look = { mode: 'choose' };
  private started = false;
  private animation = 0;
  private lastFrameAt = 0;
  private activeAt = 0;

  /** 0 で紅白の選択、1 で出場者 */
  private readonly opening = new Spring();
  private openingTarget = 0;
  private dragging = false;
  private talksVisible = false;
  private focused = NONE;

  /** 境目の位置。画面の長さに対する割合 */
  private readonly seam = new Spring(0.5);
  private tilt = 0;
  private gap = 0;
  private stickiness = 60;
  private readonly wave = new Wave();
  private readonly rings = new Rings();
  private readonly bell = new SpringCircle();
  private readonly drops: Drop[] = TIMETABLE.map(() => new SpringCircle());
  private readonly dropValues = new Float32Array(DROP_COUNT * 4);

  private readonly face = new SpringCircle();
  /** アイコンを出している出場者。引っこむ間も残す */
  private faceOwner = NONE;
  private faceReleased = false;
  private faceSize = 0;

  private readonly resizeObserver = new ResizeObserver(() => this.measure());
  private readonly listeners = new AbortController();

  constructor(
    private readonly elements: LiquidElements,
    private readonly events: LiquidEvents,
    private readonly options: LiquidOptions,
  ) {
    const { root, canvas } = elements;
    this.painter = createPainter(canvas);
    this.measure();
    this.resizeObserver.observe(root);

    const { signal } = this.listeners;
    new PointerInput(root, signal, {
      onActivity: () => this.wake(),
      onDragStart: () => (this.dragging = true),
      onDrag: (drag) => this.drag(drag),
      onDragEnd: (startTarget, resting) => this.endDrag(startTarget, resting),
      onTap: (x, y) => this.tap(x, y),
      onWheel: (deltaY) => this.wave.push(0.5, clamp(-deltaY, -30, 30) * 5),
      onWheelStep: (direction) => (this.openingTarget = direction > 0 ? 1 : 0),
      currentTarget: () => this.openingTarget,
    });
    if (!options.sideways) addEventListener('keydown', (event) => this.onKey(event), { signal });
    canvas.addEventListener('webglcontextlost', (event) => event.preventDefault(), { signal });
    canvas.addEventListener('webglcontextrestored', () => (this.painter = createWebGlPainter(canvas) ?? this.painter), {
      signal,
    });

    this.animation = requestAnimationFrame((now) => {
      this.lastFrameAt = now;
      this.wake();
      this.tick(now);
    });
  }

  setLook(look: Look): void {
    const previous = this.look;
    this.look = look;
    if (!this.started) {
      this.openingTarget = look.mode === 'talks' ? 1 : 0;
      this.opening.reset(this.openingTarget);
    } else if (look.mode !== previous.mode) {
      this.focused = NONE;
      this.openingTarget = look.mode === 'talks' ? 1 : 0;
      if (look.mode === 'win') this.wave.push(0.5, -1600);
    }
    this.wake();
  }

  showTalks(visible: boolean): void {
    this.focused = NONE;
    this.openingTarget = visible ? 1 : 0;
    this.wave.push(0.5, visible ? -600 : 600);
    this.wake();
  }

  /** 出場者を1人だけ大きく見せる */
  focusTalk(index: number): void {
    this.focused = index;
    this.openingTarget = 1;
    this.wave.push(0.5, 500);
    this.wake();
  }

  /** 出場者を出しているかと、大きく見せている人の番号。いなければ -1 */
  get talksView(): { visible: boolean; focused: number } {
    return { visible: this.openingTarget > 0.5, focused: this.focused };
  }

  /** 選ばれた側へ液を押し出す */
  splash(side: Side): void {
    this.strikeBell();
    this.wave.push(0.5, side === 'white' ? -700 : 700);
  }

  /** 鐘を1回鳴らす。音の輪が広がり、通った所の液体がゆがむ */
  strikeBell(strength = 1): void {
    this.wake();
    if (this.options.calm) return;
    const { x, y, radius } = this.bell;
    this.rings.add(x.value, y.value, radius.value, (this.options.sideways ? 34 : 15) * strength);
    const swing = [0, 11, -8, 5, -2.5, 0].map((degrees) => ({ transform: `rotate(${degrees * strength}deg)` }));
    this.elements.bell.firstElementChild?.animate(swing, { duration: 1900, easing: 'ease-out' });
  }

  destroy(): void {
    cancelAnimationFrame(this.animation);
    this.resizeObserver.disconnect();
    this.listeners.abort();
  }

  private wake(): void {
    this.activeAt = performance.now();
  }

  private measure(): void {
    const { root, canvas } = this.elements;
    const style = getComputedStyle(root);
    this.width = Math.max(1, root.clientWidth);
    this.height = Math.max(1, root.clientHeight);
    this.pixelRatio = this.options.sideways ? 1 : Math.min(2, devicePixelRatio || 1);
    this.insetTop = parseFloat(style.paddingTop) || 0;
    this.insetBottom = parseFloat(style.paddingBottom) || 0;
    canvas.width = Math.round(this.width * this.pixelRatio);
    canvas.height = Math.round(this.height * this.pixelRatio);
    this.wake();
  }

  // ---- 1コマの計算 ----

  private readonly tick = (now: number): void => {
    this.animation = requestAnimationFrame(this.tick);
    // 触っていない間はコマ数を落とし、長く開いておいても電池を減らしにくくする
    if (now - this.activeAt > IDLE_AFTER_MS && now - this.lastFrameAt < IDLE_FRAME_MS) return;
    const dt = clamp((now - this.lastFrameAt) / 1000, 0.001, 0.034);
    const time = this.options.calm ? 0 : now / 1000;
    this.lastFrameAt = now;

    this.updateOpening(dt);
    this.updateWave(time, dt);
    this.updateSeam(time, dt);
    const layout = this.computeLayout();
    this.updateDrops(layout, time, dt);
    this.updateFace(layout, dt);
    this.updateStickiness(dt);
    this.updateBell(layout, dt);
    this.rings.update(Math.max(this.width, this.height) * 0.6);
    this.started = true;

    this.painter({
      width: this.width,
      height: this.height,
      pixelRatio: this.pixelRatio,
      sideways: this.options.sideways,
      wave: this.wave.heights,
      redEdge: layout.redEdge,
      whiteEdge: layout.whiteEdge,
      slope: layout.slope,
      drops: this.dropValues,
      stickiness: this.stickiness,
      bell: { x: this.bell.x.value, y: this.bell.y.value, radius: this.bell.radius.value },
      rings: this.rings.values,
    });
    this.updateLayers();
  };

  /** なぞって動かせる範囲 */
  private openingRange(): [number, number] {
    if (this.look.mode === 'choose') return [0, 1];
    return this.look.mode === 'talks' ? [1, 1] : [0, 0];
  }

  private updateOpening(dt: number): void {
    this.openingTarget = clamp(this.openingTarget, ...this.openingRange());
    if (!this.dragging) {
      const damping = this.options.calm ? 21 : 11.5;
      for (let i = 0; i < 2; i++) this.opening.pull(this.openingTarget, 110, damping, dt / 2);
    }
    if (this.opening.value < 0.5 && this.openingTarget < 0.5) this.focused = NONE;
  }

  private updateWave(time: number, dt: number): void {
    if (!this.options.calm) {
      const force = this.look.mode === 'counting' ? 12 : this.look.hurry ? 14 : 3;
      this.wave.push(0.5 + Math.sin(time * 0.7) * 0.5, Math.sin(time * 1.9) * force);
    }
    this.wave.update(dt);
  }

  private get restingTilt(): number {
    return this.options.sideways ? 0.1 : 0.17;
  }

  private updateSeam(time: number, dt: number): void {
    const { mode } = this.look;
    const { calm, sideways } = this.options;

    const targetTilt = mode === 'counting' ? Math.sin(time * 1.1) * 0.15 : mode === 'duel' ? 0 : this.restingTilt;
    let targetGap = sideways ? 0.0025 : 0.003;
    if (mode === 'win') targetGap = 0;
    if (mode === 'split') targetGap = sideways ? 0.5 : 1.4;
    const ease = approach(mode === 'win' ? 0.15 : 0.03, dt);
    this.tilt = lerp(this.started ? this.tilt : this.restingTilt, targetTilt, ease);
    this.gap = lerp(this.gap, targetGap, ease);

    if (mode === 'win') this.seam.pull(this.targetSeam(), 9, 4.5, dt);
    else this.seam.pull(this.targetSeam(), 90, calm ? 19 : 9, dt);
  }

  private targetSeam(): number {
    const { mode, picked, winner, redLead = 0 } = this.look;
    // 傾いた境目が画面の外へ出きる位置
    const offscreen = 0.68 + this.restingTilt / 2;
    if (mode === 'win' && winner === 'red') return 0.5 + offscreen;
    if (mode === 'win' && winner === 'white') return 0.5 - offscreen;
    if (mode === 'duel') return 0.5 + redLead * 0.08;
    if (mode === 'choose' && picked) return picked === 'red' ? 0.66 : 0.34;
    return 0.5;
  }

  private computeLayout(): Layout {
    const { width, height, insetTop, insetBottom } = this;
    const { sideways } = this.options;
    const openness = clamp(this.opening.value, -0.03, 1.1);
    const wide = width > height * 1.15;
    const crossLength = sideways ? width : height;

    // 出場者を出すと、紅は上（左）の帯まで縮み、白は画面の外へ出る
    const middle = crossLength * this.seam.value;
    const halfGap = (crossLength * this.gap) / 2;
    const band = insetTop + 44;
    const redEdge = lerp(middle - halfGap, sideways ? -40 : band, openness);
    const whiteEdge = lerp(middle + halfGap, sideways ? width + 40 : height + 46, openness);

    const footer = sideways ? 250 : height < 480 ? 78 : 112;
    const talksTop = sideways ? 90 : band + 10;
    const talksBottom = height - insetBottom - footer;
    const talksHeight = talksBottom - talksTop;
    const dropRadius = wide
      ? Math.min(width * 0.11, talksHeight * 0.235, sideways ? 178 : 130)
      : Math.min(width * 0.2, talksHeight * 0.108, 92);
    const largest = sideways ? 390 : width > 900 ? 300 : 180;
    const focusedRadius = Math.min(width * 0.42, largest, talksHeight * 0.46);

    return {
      openness,
      wide,
      crossLength,
      redEdge,
      whiteEdge,
      middle,
      slope: crossLength * this.tilt * clamp(1 - openness * 1.1),
      talksTop,
      talksBottom,
      dropRadius,
      focusedRadius,
      faceRadius: focusedRadius * (wide ? 0.6 : 0.42),
    };
  }

  private updateDrops(layout: Layout, time: number, dt: number): void {
    const { calm } = this.options;
    TIMETABLE.forEach((talk, index) => {
      const drop = this.drops[index]!;
      const isWhite = talk.side === 'white';
      const row = index >> 1;
      const delay = isWhite ? 0.05 + row * 0.07 : (3 - row) * 0.07;
      const emergence = smoothstep(layout.openness * 1.9 - 0.35 - delay);
      const target = this.dropTarget(layout, index, emergence, time);

      if (emergence < 0.02 && this.focused === NONE) {
        drop.reset(target.x, target.y, 0);
      } else {
        drop.moveTo(target.x, target.y, 70, calm ? 17 : 8, dt);
        drop.resizeTo(target.radius, 120, calm ? 21 : 11, dt);
      }
      this.dropValues.set([drop.x.value, drop.y.value, drop.radius.value, isWhite ? 1 : 0], index * 4);
      this.placeTalk(layout, index);
    });
  }

  private dropTarget(layout: Layout, index: number, emergence: number, time: number) {
    const { width, height } = this;
    const { wide, talksTop, talksBottom, dropRadius, focusedRadius, faceRadius } = layout;
    const { sideways } = this.options;
    const sign = TIMETABLE[index]!.side === 'white' ? 1 : -1;
    const row = index >> 1;
    const talksHeight = talksBottom - talksTop;

    let x: number;
    let y: number;
    if (wide) {
      const column = Math.min(width * (sideways ? 0.208 : 0.235), dropRadius * 2.7);
      x = width / 2 + (row - 1.5) * column + sign * 0.35 * dropRadius;
      y = lerp(talksTop, talksBottom, sign > 0 ? 0.75 : 0.25);
    } else {
      x = width / 2 + sign * Math.min(width * 0.24, dropRadius * 1.5);
      y = talksTop + talksHeight * (0.13 + row * 0.235 + sign * 0.018);
    }
    x += Math.sin(time * 0.8 + index * 2) * 4;
    y += Math.cos(time * 0.9 + index) * 4;

    // 出てくる前は、自分の組の液体の中で待つ
    if (emergence < 0.02) {
      const hidden = sign > 0 ? layout.whiteEdge + dropRadius : layout.redEdge - dropRadius;
      if (sideways) x = hidden;
      else y = hidden;
    }

    const centerX = width / 2;
    const centerY = (talksTop + talksBottom) / 2;
    if (this.focused === index) {
      return wide
        ? { x: centerX + focusedRadius * 0.5, y: centerY, radius: focusedRadius * emergence }
        : { x: centerX, y: centerY + faceRadius * 0.45, radius: focusedRadius * emergence };
    }
    if (this.focused !== NONE) {
      // ほかの出場者は、小さくして画面の端へよける
      const angle = Math.atan2(y - centerY, x - centerX);
      return {
        x: centerX + Math.cos(angle) * width * (sideways ? 0.46 : 0.75),
        y: sideways ? centerY + Math.sin(angle) * height * 0.4 : y + Math.sign(y - centerY) * focusedRadius * 0.2,
        radius: dropRadius * (sideways ? 0.34 : 0.42),
      };
    }
    const isCurrent = this.look.mode === 'talks' && this.look.currentTalk === index;
    return { x, y, radius: dropRadius * emergence * (isCurrent ? 1.1 : 1) };
  }

  /** しずくの上に、名前と題名を重ねる */
  private placeTalk(layout: Layout, index: number): void {
    const { wide, dropRadius, focusedRadius } = layout;
    const element = this.elements.talks[index]!;
    const drop = this.drops[index]!;
    const isFocused = this.focused === index;

    const textWidth = Math.round(isFocused ? focusedRadius * (wide ? 1.45 : 1.62) : dropRadius * 1.92);
    if (drop.textWidth !== textWidth) {
      drop.textWidth = textWidth;
      element.style.width = `${textWidth}px`;
      element.style.setProperty('--drop-radius', `${dropRadius}px`);
      element.style.setProperty('--focused-radius', `${focusedRadius}px`);
    }
    element.classList.toggle('focused', isFocused);
    element.classList.toggle('below-face', isFocused && !wide);

    const yieldsToFocused = this.focused !== NONE && !isFocused;
    setOpacity(element, yieldsToFocused ? 0 : clamp((drop.radius.value / dropRadius - 0.7) * 4));
    element.style.transform = centeredAt(drop);
  }

  /** 大きくなったしずくから小さなしずくがちぎれ、その中にアイコンが開く */
  private updateFace(layout: Layout, dt: number): void {
    const { calm, sideways } = this.options;
    const { faces } = this.elements;
    const { face, focused } = this;
    const { wide, focusedRadius, faceRadius } = layout;

    if (focused !== NONE && this.faceOwner !== focused) {
      const owner = this.drops[focused]!;
      this.faceOwner = focused;
      this.faceReleased = false;
      face.reset(owner.x.value, owner.y.value, 0);
      Array.from(faces.children).forEach((child, i) => child.classList.toggle('on', i === focused));
    }

    if (this.faceOwner !== NONE) {
      const owner = this.drops[this.faceOwner]!;
      const released = focused === this.faceOwner && owner.radius.value > focusedRadius * 0.6;
      if (released && !this.faceReleased) {
        this.faceReleased = true;
        if (!calm) this.rings.add(owner.x.value, owner.y.value, owner.radius.value, sideways ? 26 : 13);
      }
      // 横長なら左へ、縦長なら上へ飛び出す
      const x = owner.x.value - (released && wide ? focusedRadius * 1.4 : 0);
      const y = owner.y.value - (released && !wide ? focusedRadius * 0.9 : 0);
      face.moveTo(x, y, 120, calm ? 20 : 11, dt);
      face.resizeTo(released ? faceRadius : 0, 130, calm ? 22 : 12, dt);

      const size = Math.round(faceRadius * 2);
      if (this.faceSize !== size) {
        this.faceSize = size;
        faces.style.width = faces.style.height = `${size}px`;
      }
      const scale = face.radius.value / faceRadius;
      const rotation = (1 - Math.min(1, scale)) * -50;
      faces.style.transform = `${centeredAt(face)} rotate(${rotation.toFixed(1)}deg) scale(${scale.toFixed(3)})`;
      faces.style.opacity = String(clamp(scale * 3 - 0.6));

      const isWhite = TIMETABLE[this.faceOwner]!.side === 'white';
      const radius = face.radius.value * 1.08;
      this.dropValues.set([face.x.value, face.y.value, radius, isWhite ? 1 : 0], TIMETABLE.length * 4);
      if (focused === NONE && face.radius.value < 1) {
        this.faceOwner = NONE;
        this.dropValues.fill(0, TIMETABLE.length * 4);
      }
    }
    faces.style.visibility = this.faceOwner !== NONE && face.radius.value > 1 ? 'visible' : 'hidden';
  }

  /** 動いている間はよく溶け合い、落ち着くと1つずつのしずくに分かれる */
  private updateStickiness(dt: number): void {
    const settled = this.opening.value > 0.9 && Math.abs(this.opening.velocity) < 0.25;
    let target = settled ? 6 : 62;
    if (this.focused !== NONE) target = this.options.sideways ? 70 : 34;
    this.stickiness = lerp(this.stickiness, target, approach(0.12, dt));
  }

  /** 境目の真ん中に浮かび、出場者を見る間は下へ移る */
  private updateBell(layout: Layout, dt: number): void {
    const { width, height, bell } = this;
    const { mode, winner } = this.look;
    const { sideways } = this.options;
    const duelBell = mode === 'duel' ? this.look.duelBell : undefined;
    const moved = smoothstep(layout.openness * 1.3);
    const seam = layout.middle + this.wave.heightAt(duelBell?.y ?? 0.5);

    let restingRadius = sideways ? 168 : Math.min(width * 0.15, height * 0.08, width > 900 ? 96 : 60);
    if (mode === 'win') restingRadius = 0;
    if (mode === 'duel') restingRadius = duelBell?.radius ?? 0;
    if (mode === 'split') restingRadius = sideways && !winner ? 170 : 0;

    const heightRatio = mode === 'split' ? 0.36 : (duelBell?.y ?? 0.5);
    const from = sideways ? { x: seam, y: height * heightRatio } : { x: width / 2, y: seam };
    const to = sideways
      ? { x: width - 150, y: height - 130, radius: 78 }
      : {
          x: width / 2,
          y: height - this.insetBottom - (height < 480 ? 40 : 60),
          radius: Math.min(restingRadius, 42),
        };
    const x = lerp(from.x, to.x, moved);
    const y = lerp(from.y, to.y, moved);
    const radius = lerp(restingRadius, to.radius, moved);

    if (!this.started) bell.reset(x, y, radius);
    bell.moveTo(x, y, 90, 15, dt);
    bell.resizeTo(radius, 90, 14, dt);

    const { style } = this.elements.bell;
    style.transform = `${centeredAt(bell)} scale(${((bell.radius.value * 1.42) / 100).toFixed(3)})`;
    style.opacity = String(clamp(bell.radius.value / 20 - 0.3));
  }

  private updateLayers(): void {
    setOpacity(this.elements.front, clamp(1 - this.opening.value * 2.4));
    setOpacity(this.elements.back, clamp(this.opening.value * 3 - 1.9));
    const visible = this.openingTarget > 0.5;
    if (visible === this.talksVisible) return;
    this.talksVisible = visible;
    this.events.onTalksToggle?.(visible);
  }

  // ---- 操作 ----

  private drag({ x, y, dx, dy, dt }: { x: number; y: number; dx: number; dy: number; dt: number }): void {
    this.wave.push(x / this.width, clamp(dy, -40, 40) * 20);
    for (const drop of this.drops) {
      if (drop.radius.value <= 5 || drop.distanceTo(x, y) >= drop.radius.value * 1.5) continue;
      drop.x.velocity += dx * 7;
      drop.y.velocity += dy * 5;
    }
    // 端まで来たら、動きを重くする
    const [min, max] = this.openingRange();
    const beyond = (this.opening.value <= min && dy > 0) || (this.opening.value >= max && dy < 0);
    const delta = (-dy / (this.height * 0.5)) * (beyond || min === max ? 0.2 : 1);
    this.opening.value += delta;
    this.opening.velocity = lerp(this.opening.velocity, delta / Math.max(0.004, dt), 0.45);
  }

  /** resting：指を止めてから離した */
  private endDrag(startTarget: number, resting: boolean): void {
    this.dragging = false;
    this.opening.velocity = resting ? 0 : clamp(this.opening.velocity, -6, 6);
    const moved = this.opening.value - startTarget + this.opening.velocity * 0.16;
    if (Math.abs(moved) > 0.2) this.openingTarget = moved > 0 ? 1 : 0;
  }

  private tap(x: number, y: number): void {
    if (this.bell.distanceTo(x, y) < Math.max(36, this.bell.radius.value * 1.15)) {
      this.strikeBell();
      this.events.onPoke?.();
      return;
    }
    if (this.opening.value > 0.6) {
      const tapped = this.drops.findIndex((drop) => drop.distanceTo(x, y) < drop.radius.value);
      this.focused = this.focused === NONE ? tapped : NONE;
      this.wave.push(x / this.width, 300);
      return;
    }
    if (this.look.mode === 'choose' && this.opening.value < 0.3) {
      const seam = this.height * (this.seam.value - (x / this.width - 0.5) * this.restingTilt);
      this.events.onPick?.(y < seam ? 'red' : 'white');
      return;
    }
    this.wave.push(x / this.width, 700);
  }

  private onKey({ key }: KeyboardEvent): void {
    if (key === 'ArrowDown') this.openingTarget = 1;
    if (key === 'ArrowUp' || key === 'Escape') {
      this.focused = NONE;
      this.openingTarget = 0;
    }
    this.wake();
  }
}

const centeredAt = ({ x, y }: SpringCircle) =>
  `translate(${x.value.toFixed(1)}px, ${y.value.toFixed(1)}px) translate(-50%, -50%)`;

function setOpacity(element: HTMLElement, opacity: number): void {
  element.style.opacity = String(opacity);
  element.style.visibility = opacity < 0.02 ? 'hidden' : 'visible';
}
