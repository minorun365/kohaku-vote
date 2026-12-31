import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  BatchWriteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  type BatchWriteCommandInput,
} from '@aws-sdk/lib-dynamodb';
import type { BallotKind, Count, Progress, Room, Side } from '../../shared/game.js';
import type { Ballot, Store } from './store.js';

type WriteRequest = NonNullable<BatchWriteCommandInput['RequestItems']>[string][number];

const RETENTION_SECONDS = 60 * 86_400;
/** BatchWriteItem が1回で受け付ける件数 */
const BATCH_SIZE = 25;
/** 項目が1つだけの区画で使うソートキー */
const SINGLE = '-';

const nowSeconds = () => Math.floor(Date.now() / 1000);
const expiry = () => nowSeconds() + RETENTION_SECONDS;
const ballotKey = (room: Room, kind: BallotKind) => `${room}#${kind}`;

/** 1つの表にすべてを置く。票は「部屋#種類」の区画に、ブラウザごとの乱数をソートキーにして入れる */
export class DynamoStore implements Store {
  private readonly db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

  constructor(private readonly table: string) {}

  async getProgress(room: Room): Promise<Progress> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: { pk: `${room}#progress`, sk: SINGLE }, ConsistentRead: true }),
    );
    return (Item?.progress as Progress | undefined) ?? { generation: 0 };
  }

  async saveProgress(room: Room, previous: Progress, next: Progress): Promise<boolean> {
    // DynamoDB は項目の並び順を保たないので、中身ではなく連番を比べる
    const revision = previous.revision ?? 0;
    return this.putIf(
      {
        pk: `${room}#progress`,
        sk: SINGLE,
        progress: { ...next, revision: revision + 1 },
        revision: revision + 1,
        ttl: expiry(),
      },
      'attribute_not_exists(pk) OR revision = :revision',
      { ':revision': revision },
    );
  }

  async countBallots(room: Room, kind: BallotKind): Promise<Count> {
    const count: Count = { red: 0, white: 0 };
    for (const { side } of await this.listBallots(room, kind)) count[side]++;
    return count;
  }

  async hasBallot(room: Room, kind: BallotKind, voterId: string): Promise<boolean> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: { pk: ballotKey(room, kind), sk: voterId } }),
    );
    return Item !== undefined;
  }

  async putBallots(room: Room, kind: BallotKind, ballots: Ballot[]): Promise<void> {
    await this.batchWrite(
      ballots.map(({ voterId, side }) => ({
        PutRequest: { Item: { pk: ballotKey(room, kind), sk: voterId, side, at: Date.now(), ttl: expiry() } },
      })),
    );
  }

  async clearBallots(room: Room, kind: BallotKind): Promise<void> {
    const ballots = await this.listBallots(room, kind);
    await this.batchWrite(ballots.map(({ sk }) => ({ DeleteRequest: { Key: { pk: ballotKey(room, kind), sk } } })));
  }

  async getPokes(room: Room): Promise<number> {
    const { Item } = await this.db.send(
      new GetCommand({ TableName: this.table, Key: { pk: `${room}#pokes`, sk: SINGLE } }),
    );
    return Number(Item?.total ?? 0);
  }

  async addPokes(room: Room, amount: number): Promise<number> {
    return this.increment(`${room}#pokes`, amount, expiry());
  }

  async resetPokes(room: Room): Promise<void> {
    await this.db.send(
      new PutCommand({ TableName: this.table, Item: { pk: `${room}#pokes`, sk: SINGLE, total: 0, ttl: expiry() } }),
    );
  }

  async consumeQuota(key: string, limit: number, { windowSeconds = 0, amount = 1 } = {}): Promise<boolean> {
    if (!windowSeconds) return (await this.increment(`quota#${key}`, amount, expiry())) <= limit;
    const window = Math.floor(nowSeconds() / windowSeconds);
    const total = await this.increment(`quota#${key}#${window}`, amount, (window + 2) * windowSeconds);
    return total <= limit;
  }

  async claimDevice(key: string, voterId: string): Promise<boolean> {
    return this.putIf(
      { pk: `device#${key}`, sk: SINGLE, voterId, ttl: expiry() },
      'attribute_not_exists(pk) OR voterId = :voterId',
      { ':voterId': voterId },
    );
  }

  /** 条件に合えば書いて true、合わなければ何も書かずに false を返す */
  private async putIf(item: Record<string, unknown>, condition: string, values: Record<string, unknown>) {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: item,
          ConditionExpression: condition,
          ExpressionAttributeValues: values,
        }),
      );
      return true;
    } catch (error) {
      if (error instanceof ConditionalCheckFailedException) return false;
      throw error;
    }
  }

  private async increment(pk: string, amount: number, ttl: number): Promise<number> {
    const { Attributes } = await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk, sk: SINGLE },
        UpdateExpression: 'ADD #total :amount SET #ttl = :ttl',
        ExpressionAttributeNames: { '#total': 'total', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':amount': amount, ':ttl': ttl },
        ReturnValues: 'UPDATED_NEW',
      }),
    );
    return Number(Attributes?.total ?? 0);
  }

  private async listBallots(room: Room, kind: BallotKind) {
    const ballots: { sk: string; side: Side }[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const page = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': ballotKey(room, kind) },
          ConsistentRead: true,
          ExclusiveStartKey: startKey,
        }),
      );
      ballots.push(...((page.Items ?? []) as typeof ballots));
      startKey = page.LastEvaluatedKey;
    } while (startKey);
    return ballots;
  }

  private async batchWrite(requests: WriteRequest[]): Promise<void> {
    for (let start = 0; start < requests.length; start += BATCH_SIZE) {
      let remaining = requests.slice(start, start + BATCH_SIZE);
      while (remaining.length) {
        const { UnprocessedItems } = await this.db.send(
          new BatchWriteCommand({ RequestItems: { [this.table]: remaining } }),
        );
        remaining = UnprocessedItems?.[this.table] ?? [];
        if (remaining.length) await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  }
}
