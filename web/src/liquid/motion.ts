export const clamp = (x: number, min = 0, max = 1) => Math.min(max, Math.max(min, x));
export const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

/** 0 から 1 へ、始めと終わりをゆるやかに動かす */
export function smoothstep(x: number): number {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
}

/** 1秒後に残りの差が remaining 倍になる速さで近づけるときの、1コマ分の割合 */
export const approach = (remaining: number, dt: number) => 1 - Math.pow(remaining, dt);

/** ばねで目標へ引っぱられる値 */
export class Spring {
  velocity = 0;

  constructor(public value = 0) {}

  pull(target: number, stiffness: number, damping: number, dt: number): void {
    this.velocity += ((target - this.value) * stiffness - this.velocity * damping) * dt;
    this.value += this.velocity * dt;
  }

  /** 止まった状態で置き直す */
  reset(value: number): void {
    this.value = value;
    this.velocity = 0;
  }
}

/** 位置と半径をばねで動かす円 */
export class SpringCircle {
  readonly x = new Spring();
  readonly y = new Spring();
  readonly radius = new Spring();

  reset(x: number, y: number, radius: number): void {
    this.x.reset(x);
    this.y.reset(y);
    this.radius.reset(radius);
  }

  moveTo(x: number, y: number, stiffness: number, damping: number, dt: number): void {
    this.x.pull(x, stiffness, damping, dt);
    this.y.pull(y, stiffness, damping, dt);
  }

  resizeTo(radius: number, stiffness: number, damping: number, dt: number): void {
    this.radius.pull(radius, stiffness, damping, dt);
    this.radius.value = Math.max(0, this.radius.value);
  }

  distanceTo(x: number, y: number): number {
    return Math.hypot(this.x.value - x, this.y.value - y);
  }
}
