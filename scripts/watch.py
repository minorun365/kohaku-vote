"""当日の監視と、あとからの調査に使う。

  uv run --with boto3 python scripts/watch.py [分]             直近の遮断・拒否・司会の操作・アラームを出す（既定は60分）
  uv run --with boto3 python scripts/watch.py --block <IP>     その送信元を、その場で断る
  uv run --with boto3 python scripts/watch.py --unblock <IP>   断るのをやめる

KohakuEdge をデプロイし直すと、断る送信元の一覧は空に戻る。
"""

import ipaddress
import json
import sys
import time
from collections import Counter

import boto3

APP_REGION = "ap-northeast-1"
EDGE_REGION = "us-east-1"
WAF_LOG_GROUP = "aws-waf-logs-kohaku-vote-blocked"
API_LOG_GROUP = "/aws/lambda/kohaku-vote-api"


def update_blocked(address: str, block: bool) -> None:
    network = ipaddress.ip_network(address, strict=False)
    waf = boto3.client("wafv2", region_name=EDGE_REGION)
    name = f"kohaku-vote-blocked-ipv{network.version}"
    ip_sets = waf.list_ip_sets(Scope="CLOUDFRONT", Limit=100)["IPSets"]
    target = {"Name": name, "Scope": "CLOUDFRONT", "Id": next(s["Id"] for s in ip_sets if s["Name"] == name)}
    current = waf.get_ip_set(**target)
    addresses = set(current["IPSet"]["Addresses"])
    if block:
        addresses.add(str(network))
    else:
        addresses.discard(str(network))
    waf.update_ip_set(**target, Addresses=sorted(addresses), LockToken=current["LockToken"])
    print(name, sorted(addresses))


def read_logs(region: str, log_group: str, since_ms: int, pattern: str = "") -> list[dict]:
    pages = (
        boto3.client("logs", region_name=region)
        .get_paginator("filter_log_events")
        .paginate(logGroupName=log_group, startTime=since_ms, filterPattern=pattern)
    )
    rows = []
    for page in pages:
        for event in page["events"]:
            # Lambda は行の頭に時刻と番号を付ける。WAF は最初に、JSON でない疎通確認の文を1行書く
            _, brace, rest = event["message"].partition("{")
            if brace:
                rows.append(json.loads(brace + rest))
    return rows


def print_top(counter: Counter) -> None:
    for key, count in counter.most_common(10):
        print("  ", count, *key)


def report(minutes: int) -> None:
    since_ms = int((time.time() - 60 * minutes) * 1000)

    blocked = read_logs(EDGE_REGION, WAF_LOG_GROUP, since_ms)
    print(f"WAF の遮断 {len(blocked)}件")
    requests = [(row["terminatingRuleId"], row["httpRequest"]) for row in blocked]
    print_top(Counter((rule, request["clientIp"], request["country"]) for rule, request in requests))

    rows = read_logs(APP_REGION, API_LOG_GROUP, since_ms, "{ $.audit = 1 }")
    ballots = [row for row in rows if row["path"] == "/api/ballot" and row["status"] == 200]
    voters = Counter((row["source"],) for row in ballots if not row.get("changing"))
    print(f"\n受け付けた票 {len(ballots)}件（選び直しを含む）")
    print("1つの回線からの人数（上位）")
    print_top(voters)

    refused = [row for row in rows if row["status"] >= 400]
    print(f"\n拒否と失敗 {len(refused)}件")
    print_top(Counter((row["status"], row["code"], row["path"], row.get("address", "")) for row in refused))

    print("\n司会の操作")
    for row in rows:
        if row["path"] != "/api/host" or row["status"] != 200 or row["action"] in ("check", "result"):
            continue
        detail = row.get("result") or row.get("erased") or ""
        print("  ", row["at"], row["room"], row["action"], json.dumps(detail, ensure_ascii=False))

    print("\nアラーム")
    for region in (EDGE_REGION, APP_REGION):
        cloudwatch = boto3.client("cloudwatch", region_name=region)
        for alarm in cloudwatch.describe_alarms(AlarmNamePrefix="紅白投票アプリ")["MetricAlarms"]:
            print("  ", alarm["AlarmName"], alarm["StateValue"])


def main() -> None:
    args = sys.argv[1:]
    if args and args[0] in ("--block", "--unblock"):
        update_blocked(args[1], block=args[0] == "--block")
    else:
        report(int(args[0]) if args else 60)


if __name__ == "__main__":
    main()
