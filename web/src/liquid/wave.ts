import { clamp } from './motion';
import { WAVE_POINTS } from './shader';

const MAX_HEIGHT = 120;
const NEIGHBOR_STIFFNESS = 420;
const RETURN_STIFFNESS = 46;
const DAMPING = 2.6;
const STEPS = 2;

/** 紅白の境目の波。隣の点どうしをばねでつなぎ、揺れを横へ伝える */
export class Wave {
  readonly heights = new Float32Array(WAVE_POINTS);
  private readonly velocities = new Float32Array(WAVE_POINTS);

  /** 境目に沿った 0〜1 の位置を押す */
  push(position: number, force: number): void {
    for (let i = 0; i < WAVE_POINTS; i++) {
      const distance = i / (WAVE_POINTS - 1) - position;
      this.velocities[i]! += force * Math.exp(-distance * distance * 22);
    }
  }

  update(dt: number): void {
    const { heights, velocities } = this;
    const step = dt / STEPS;
    for (let n = 0; n < STEPS; n++) {
      for (let i = 0; i < WAVE_POINTS; i++) {
        const height = heights[i]!;
        const before = heights[Math.max(0, i - 1)]!;
        const after = heights[Math.min(WAVE_POINTS - 1, i + 1)]!;
        const force =
          (before + after - 2 * height) * NEIGHBOR_STIFFNESS - height * RETURN_STIFFNESS - velocities[i]! * DAMPING;
        velocities[i]! += force * step;
      }
      for (let i = 0; i < WAVE_POINTS; i++) {
        heights[i] = clamp(heights[i]! + velocities[i]! * step, -MAX_HEIGHT, MAX_HEIGHT);
      }
    }
  }

  heightAt(position: number): number {
    return this.heights[Math.round(clamp(position) * (WAVE_POINTS - 1))]!;
  }
}
