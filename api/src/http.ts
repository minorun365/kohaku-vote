import type { LambdaFunctionURLResult } from 'aws-lambda';

/** 利用者に見せる文を持つエラー。handler がそのまま返事にする */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badInput = () => new HttpError(400, 'bad_input', '送る内容の形が正しくありません。');

export function json(statusCode: number, body: unknown, cacheControl = 'no-store'): LambdaFunctionURLResult {
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': cacheControl,
      'x-content-type-options': 'nosniff',
    },
    body: JSON.stringify(body),
  };
}

/** 回数を数える単位。IPv6 は1人で大量のアドレスを使えるので、契約の単位（/64）にまとめる */
export function networkOf(viewerAddress: string): string {
  const address = viewerAddress.replace(/:\d+$/, '');
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const omitted = tail === undefined ? 0 : Math.max(0, 8 - headGroups.length - tailGroups.length);
  const groups = [...headGroups, ...Array<string>(omitted).fill('0'), ...tailGroups];
  const prefix = groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16));
  return `${prefix.join(':')}::/64`;
}
