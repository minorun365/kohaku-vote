import * as cdk from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { config } from './config.js';

/** 守りの検査でわざとアラームを鳴らす間、scripts/attack.py が通知を止める時刻を書く */
const QUIET_PARAMETER = '/kohaku-vote/quiet-until';
const QUIET_REGION = 'ap-northeast-1';

const NOTIFIER_CODE = `
import os
import time

import boto3

MAX_QUIET_SECONDS = 900


def is_quiet():
    try:
        ssm = boto3.client("ssm", region_name=os.environ["QUIET_REGION"])
        until = float(ssm.get_parameter(Name=os.environ["QUIET_PARAMETER"])["Parameter"]["Value"])
    except Exception as error:
        # 読めないときは通知する
        print("quiet-until", type(error).__name__)
        return False
    return 0 < until - time.time() <= MAX_QUIET_SECONDS


def handler(event, context):
    alarm = event["alarmData"]
    if alarm["state"]["value"] != "ALARM" or is_quiet():
        return
    topic = os.environ["TOPIC_ARN"]
    boto3.client("sns", region_name=topic.split(":")[3]).publish(
        TopicArn=topic,
        Subject=alarm["alarmName"][:100],
        Message=alarm["configuration"].get("description", ""),
    )
`;

export type AlarmProps = {
  /** そのまま通知の件名になる */
  name: string;
  description: string;
  metric: cloudwatch.IMetric;
  threshold: number;
  evaluationPeriods?: number;
};

/** アラームを足し、鳴ったときに1通だけ知らせる */
export class Alarms {
  private readonly notifier?: lambda.Function;

  constructor(private readonly stack: cdk.Stack) {
    if (config.alarmTopicArn) this.notifier = this.createNotifier(config.alarmTopicArn);
  }

  add(id: string, { name, description, metric, threshold, evaluationPeriods = 1 }: AlarmProps): void {
    const alarm = new cloudwatch.Alarm(this.stack, `${id}Alarm`, {
      alarmName: `紅白投票アプリ｜${name}`,
      alarmDescription: description,
      metric,
      threshold,
      evaluationPeriods,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    const { notifier } = this;
    if (notifier) alarm.addAlarmAction({ bind: () => ({ alarmActionArn: notifier.functionArn }) });
  }

  /** アラームは別のリージョンの SNS を直接呼べないので、Lambda を挟む */
  private createNotifier(topicArn: string): lambda.Function {
    const { stack } = this;
    const notifier = new lambda.Function(stack, 'Notifier', {
      functionName: 'kohaku-vote-notifier',
      runtime: lambda.Runtime.PYTHON_3_14,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromInline(NOTIFIER_CODE),
      timeout: cdk.Duration.seconds(15),
      environment: { TOPIC_ARN: topicArn, QUIET_PARAMETER, QUIET_REGION },
      logGroup: new logs.LogGroup(stack, 'NotifierLogs', {
        logGroupName: '/aws/lambda/kohaku-vote-notifier',
        retention: logs.RetentionDays.SIX_MONTHS,
        removalPolicy: cdk.RemovalPolicy.DESTROY,
      }),
    });
    notifier.addToRolePolicy(new iam.PolicyStatement({ actions: ['sns:Publish'], resources: [topicArn] }));
    notifier.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [`arn:aws:ssm:${QUIET_REGION}:${stack.account}:parameter${QUIET_PARAMETER}`],
      }),
    );
    notifier.addPermission('Alarms', {
      principal: new iam.ServicePrincipal('lambda.alarms.cloudwatch.amazonaws.com'),
      sourceAccount: stack.account,
      sourceArn: `arn:aws:cloudwatch:${stack.region}:${stack.account}:alarm:*`,
    });
    return notifier;
  }
}
