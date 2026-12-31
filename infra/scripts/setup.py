"""証明書・司会用の鍵・DNS を用意する。何度流しても同じ状態になる。

  uv run --with boto3 python infra/scripts/setup.py cert    KohakuEdge のあと。証明書と鍵を作り、infra/.edge.json を書く
  uv run --with boto3 python infra/scripts/setup.py alias   KohakuApp のあと。ドメインを CloudFront へ向ける

環境変数 APP_DOMAIN と HOSTED_ZONE_ID が要る。Route 53 が別のアカウントにあるときは、DNS_PROFILE に profile 名を入れる。
司会用の鍵は SSM パラメータストアに置き、アプリへはハッシュだけを渡す。
"""

import hashlib
import json
import os
import secrets
import sys
import time
from pathlib import Path

import boto3

APP_REGION = "ap-northeast-1"
EDGE_REGION = "us-east-1"
DOMAIN = os.environ["APP_DOMAIN"]
HOST_KEY_PARAMETER = "/kohaku-vote/host-key"
EDGE_FILE = Path(__file__).resolve().parent.parent / ".edge.json"
# CloudFront へ別名を向けるときに使う、AWS 共通のホストゾーン ID
CLOUDFRONT_ZONE_ID = "Z2FDTNDATAQYW2"
TAGS = [{"Key": "Project", "Value": "kohaku-vote"}]


def read_edge() -> dict:
    return json.loads(EDGE_FILE.read_text()) if EDGE_FILE.exists() else {}


def write_edge(**values) -> None:
    EDGE_FILE.write_text(json.dumps({**read_edge(), **values}, indent=2) + "\n")


def upsert_record(name: str, record_type: str, **record) -> None:
    route53 = boto3.Session(profile_name=os.environ.get("DNS_PROFILE")).client("route53")
    record_set = {"Name": name, "Type": record_type, **record}
    route53.change_resource_record_sets(
        HostedZoneId=os.environ["HOSTED_ZONE_ID"],
        ChangeBatch={"Changes": [{"Action": "UPSERT", "ResourceRecordSet": record_set}]},
    )


def find_certificate(acm) -> str | None:
    pages = acm.get_paginator("list_certificates").paginate(CertificateStatuses=["PENDING_VALIDATION", "ISSUED"])
    for page in pages:
        for certificate in page["CertificateSummaryList"]:
            if certificate["DomainName"] == DOMAIN:
                return certificate["CertificateArn"]
    return None


def wait_for_validation_record(acm, arn: str) -> dict:
    """証明書を頼んだ直後は、検証用のレコードがまだ返らない"""
    for _ in range(30):
        options = acm.describe_certificate(CertificateArn=arn)["Certificate"].get("DomainValidationOptions", [])
        if options and "ResourceRecord" in options[0]:
            return options[0]["ResourceRecord"]
        time.sleep(2)
    sys.exit("証明書の検証用レコードを取得できませんでした")


def ensure_certificate() -> str:
    acm = boto3.client("acm", region_name=EDGE_REGION)
    arn = find_certificate(acm)
    if not arn:
        arn = acm.request_certificate(DomainName=DOMAIN, ValidationMethod="DNS", Tags=TAGS)["CertificateArn"]
    if acm.describe_certificate(CertificateArn=arn)["Certificate"]["Status"] != "ISSUED":
        record = wait_for_validation_record(acm, arn)
        upsert_record(record["Name"], record["Type"], TTL=300, ResourceRecords=[{"Value": record["Value"]}])
        acm.get_waiter("certificate_validated").wait(
            CertificateArn=arn, WaiterConfig={"Delay": 10, "MaxAttempts": 60}
        )
    return arn


def ensure_host_key() -> str:
    ssm = boto3.client("ssm", region_name=APP_REGION)
    try:
        return ssm.get_parameter(Name=HOST_KEY_PARAMETER, WithDecryption=True)["Parameter"]["Value"]
    except ssm.exceptions.ParameterNotFound:
        key = secrets.token_urlsafe(18)
        ssm.put_parameter(Name=HOST_KEY_PARAMETER, Value=key, Type="SecureString", Tags=TAGS)
        return key


def cert() -> None:
    ssm = boto3.client("ssm", region_name=EDGE_REGION)
    write_edge(
        certificateArn=ensure_certificate(),
        webAclArn=ssm.get_parameter(Name="/kohaku-vote/web-acl-arn")["Parameter"]["Value"],
        hashSalt=read_edge().get("hashSalt") or secrets.token_urlsafe(24),
        hostKeyHash=hashlib.sha256(ensure_host_key().encode()).hexdigest(),
    )
    print("証明書を発行し、infra/.edge.json を書きました")


def find_distribution() -> dict:
    for page in boto3.client("cloudfront").get_paginator("list_distributions").paginate():
        for distribution in page["DistributionList"].get("Items", []):
            if DOMAIN in distribution["Aliases"].get("Items", []):
                return distribution
    sys.exit(f"{DOMAIN} の CloudFront が見つかりません。先に KohakuApp をデプロイしてください")


def alias() -> None:
    distribution = find_distribution()
    target = {
        "HostedZoneId": CLOUDFRONT_ZONE_ID,
        "DNSName": distribution["DomainName"],
        "EvaluateTargetHealth": False,
    }
    for record_type in ("A", "AAAA"):
        upsert_record(DOMAIN, record_type, AliasTarget=target)
    write_edge(distributionId=distribution["Id"])
    print(f"{DOMAIN} を {distribution['DomainName']} へ向けました")


if __name__ == "__main__":
    {"cert": cert, "alias": alias}[sys.argv[1]]()
