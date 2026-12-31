import type { BallotKind, Count, Progress, Room, Side } from '../../shared/game.js';
import type { Ballot, Store } from './store.js';

/** 手元の確認とテストで使う、メモリ上の保存先 */
export class MemoryStore implements Store {
  private readonly progress = new Map<Room, Progress>();
  private readonly ballots = new Map<string, Map<string, Side>>();
  private readonly counters = new Map<string, number>();
  private readonly devices = new Map<string, string>();

  async getProgress(room: Room): Promise<Progress> {
    return structuredClone(this.progress.get(room) ?? { generation: 0 });
  }

  async saveProgress(room: Room, previous: Progress, next: Progress): Promise<boolean> {
    const revision = previous.revision ?? 0;
    if ((this.progress.get(room)?.revision ?? 0) !== revision) return false;
    this.progress.set(room, structuredClone({ ...next, revision: revision + 1 }));
    return true;
  }

  async countBallots(room: Room, kind: BallotKind): Promise<Count> {
    const count: Count = { red: 0, white: 0 };
    for (const side of this.box(room, kind).values()) count[side]++;
    return count;
  }

  async hasBallot(room: Room, kind: BallotKind, voterId: string): Promise<boolean> {
    return this.box(room, kind).has(voterId);
  }

  async putBallots(room: Room, kind: BallotKind, ballots: Ballot[]): Promise<void> {
    for (const { voterId, side } of ballots) this.box(room, kind).set(voterId, side);
  }

  async clearBallots(room: Room, kind: BallotKind): Promise<void> {
    this.box(room, kind).clear();
  }

  async getPokes(room: Room): Promise<number> {
    return this.counters.get(`pokes#${room}`) ?? 0;
  }

  async addPokes(room: Room, amount: number): Promise<number> {
    return this.increment(`pokes#${room}`, amount);
  }

  async resetPokes(room: Room): Promise<void> {
    this.counters.delete(`pokes#${room}`);
  }

  async consumeQuota(key: string, limit: number, { windowSeconds = 0, amount = 1 } = {}): Promise<boolean> {
    const window = windowSeconds ? Math.floor(Date.now() / 1000 / windowSeconds) : 'all';
    return this.increment(`quota#${key}#${window}`, amount) <= limit;
  }

  async claimDevice(key: string, voterId: string): Promise<boolean> {
    if (!this.devices.has(key)) this.devices.set(key, voterId);
    return this.devices.get(key) === voterId;
  }

  private box(room: Room, kind: BallotKind): Map<string, Side> {
    const key = `${room}#${kind}`;
    let box = this.ballots.get(key);
    if (!box) this.ballots.set(key, (box = new Map()));
    return box;
  }

  private increment(key: string, amount: number): number {
    const total = (this.counters.get(key) ?? 0) + amount;
    this.counters.set(key, total);
    return total;
  }
}
