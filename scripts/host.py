"""司会の操作をコマンドから送る。司会画面が開けないときの予備。

  uv run --with boto3 python scripts/host.py <main|practice> <操作>
  uv run --with boto3 python scripts/host.py <main|practice> open    司会画面をブラウザで開く

操作は check、start、startNow、extend、closeVote、cancelVote、reveal、cancelReveal、closePrediction、
extendPrediction、reset、demo。意味は docs/operations.md にある。

環境変数 APP_DOMAIN に公開したドメインを入れる。鍵は SSM パラメータストアから読む。
"""

import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
import webbrowser

import boto3

SITE_URL = f"https://{os.environ['APP_DOMAIN']}"


def read_host_key() -> str:
    ssm = boto3.client("ssm", region_name="ap-northeast-1")
    return ssm.get_parameter(Name="/kohaku-vote/host-key", WithDecryption=True)["Parameter"]["Value"]


def send(room: str, action: str, key: str) -> str:
    body = json.dumps({"room": room, "action": action, "key": key}).encode()
    headers = {
        "origin": SITE_URL,
        "content-type": "application/json",
        "user-agent": "kohaku-vote-host",
        "x-amz-content-sha256": hashlib.sha256(body).hexdigest(),
    }
    request = urllib.request.Request(f"{SITE_URL}/api/host", body, headers)
    with urllib.request.urlopen(request, timeout=10) as response:
        return response.read().decode()


def main() -> None:
    room, action = sys.argv[1:3]
    key = read_host_key()
    if action == "open":
        query = "?r=practice" if room == "practice" else ""
        webbrowser.open(f"{SITE_URL}/host{query}#{key}")
        return
    try:
        print(send(room, action, key))
    except urllib.error.HTTPError as error:
        sys.exit(f"{error.code} {error.read().decode()}")


if __name__ == "__main__":
    main()
