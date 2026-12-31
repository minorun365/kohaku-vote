import { RING_COUNT } from './shader';

type Ring = { x: number; y: number; radius: number; startedAt: number; strength: number };

const FADE_PER_SECOND = 1.5;
const FAINTEST = 0.3;

/** 鐘から広がる音の輪 */
export class Rings {
  readonly values = new Float32Array(RING_COUNT * 4);
  private rings: Ring[] = [];

  add(x: number, y: number, radius: number, strength: number): void {
    if (this.rings.length >= RING_COUNT) this.rings.shift();
    this.rings.push({ x, y, radius, strength, startedAt: performance.now() });
  }

  /** speed は1秒に広がる長さ */
  update(speed: number): void {
    const now = performance.now();
    const active = this.rings
      .map((ring) => {
        const age = (now - ring.startedAt) / 1000;
        return { ring, age, strength: ring.strength * Math.exp(-age * FADE_PER_SECOND) };
      })
      .filter(({ strength }) => strength >= FAINTEST);
    this.rings = active.map(({ ring }) => ring);
    this.values.fill(0);
    active.forEach(({ ring, age, strength }, i) => {
      this.values.set([ring.x, ring.y, ring.radius + age * speed, strength], i * 4);
    });
  }
}
