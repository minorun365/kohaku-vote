import * as cdk from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import type { Construct } from 'constructs';
import { Alarms } from './alarms.js';
import { allowOnly, config, edgeOutputs, limits } from './config.js';
import * as waf from './waf-rules.js';

const WEB_ACL_NAME = 'kohaku-vote-web';
/** WAF のログの送り先は、名前を aws-waf-logs- で始める決まり */
const LOG_GROUP_NAME = 'aws-waf-logs-kohaku-vote-blocked';
const CRAWLERS = ['googlebot', 'bingbot', 'crawler', 'spider'];

const refusal = (error: string, message: string) => ({
  contentType: 'APPLICATION_JSON',
  content: JSON.stringify({ error, message }),
});

/** CloudFront に付ける WAF。us-east-1 にしか置けない */
export class EdgeStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);
    const webAcl = this.createWebAcl();
    this.logBlockedRequests(webAcl);
    this.addAlarms();
    new ssm.StringParameter(this, 'WebAclArn', {
      parameterName: '/kohaku-vote/web-acl-arn',
      stringValue: webAcl.attrArn,
    });
  }

  private createWebAcl(): wafv2.CfnWebACL {
    const isPost = waf.methodIs('POST');
    const fromThisSite = waf.headerIs('origin', `https://${config.domain}`);
    const claimsCrawler = waf.or(...CRAWLERS.map((name) => waf.headerContains('user-agent', name)));
    const blockedSources = waf.fromIpSets(
      this.createIpSet('BlockedV4', 'blocked', 'IPV4'),
      this.createIpSet('BlockedV6', 'blocked', 'IPV6'),
    );

    return new wafv2.CfnWebACL(this, 'WebAcl', {
      name: WEB_ACL_NAME,
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      visibilityConfig: waf.visibility(WEB_ACL_NAME),
      customResponseBodies: {
        too_many: refusal('per_network', '少し間をあけてから、もう一度押してください。'),
        forbidden: refusal('forbidden', 'このアプリの画面から送ってください。'),
      },
      rules: [
        ...this.createAllowOnlyRules(),
        // 手で断る送信元。scripts/watch.py --block で、その場で足せる
        waf.blockRule(1, 'blocked-ip', 'forbidden', blockedSources),
        // 携帯の回線は大勢で同じ IP を使うので、回数の上限は1人分よりずっと広く取る
        waf.blockRule(2, 'host-per-ip', 'too_many', waf.moreThan(limits.hostRequests, waf.pathIs('/api/host'))),
        waf.blockRule(3, 'post-per-ip', 'too_many', waf.moreThan(limits.posts, isPost)),
        waf.blockRule(4, 'all-per-ip', 'too_many', waf.moreThan(limits.requests)),
        waf.blockRule(5, 'post-foreign-origin', 'forbidden', waf.and(isPost, waf.not(fromThisSite))),
        waf.blockRule(6, 'api-fake-crawler', 'forbidden', waf.and(waf.pathStartsWith('/api/'), claimsCrawler)),
        waf.managedRule(10, 'AWSManagedRulesAmazonIpReputationList'),
        waf.managedRule(11, 'AWSManagedRulesKnownBadInputsRuleSet'),
        waf.managedRule(12, 'AWSManagedRulesCommonRuleSet'),
      ],
    });
  }

  /** infra/.allow-only.json がある間は、そこに書いた回線だけを通す */
  private createAllowOnlyRules(): wafv2.CfnWebACL.RuleProperty[] {
    if (!allowOnly) return [];
    const { v4, v6 } = allowOnly;
    const allowed = waf.fromIpSets(
      this.createIpSet('AllowedV4', 'allowed', 'IPV4', v4 ? [`${v4}/32`] : []),
      this.createIpSet('AllowedV6', 'allowed', 'IPV6', v6 ? [`${v6}/128`] : []),
    );
    return [waf.blockRule(0, 'allow-only', 'forbidden', waf.not(allowed))];
  }

  private createIpSet(id: string, name: string, version: 'IPV4' | 'IPV6', addresses: string[] = []): wafv2.CfnIPSet {
    return new wafv2.CfnIPSet(this, id, {
      name: `kohaku-vote-${name}-${version.toLowerCase()}`,
      scope: 'CLOUDFRONT',
      ipAddressVersion: version,
      addresses,
    });
  }

  /** 遮断した要求だけを1年残す */
  private logBlockedRequests(webAcl: wafv2.CfnWebACL): void {
    const logGroup = new logs.LogGroup(this, 'BlockedLogs', {
      logGroupName: LOG_GROUP_NAME,
      retention: logs.RetentionDays.ONE_YEAR,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    const logGroupArn = this.formatArn({
      service: 'logs',
      resource: 'log-group',
      resourceName: logGroup.logGroupName,
      arnFormat: cdk.ArnFormat.COLON_RESOURCE_NAME,
    });
    const writePolicy = new logs.CfnResourcePolicy(this, 'BlockedLogsWrite', {
      policyName: 'kohaku-vote-waf-logs',
      policyDocument: JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { Service: 'delivery.logs.amazonaws.com' },
            Action: ['logs:CreateLogStream', 'logs:PutLogEvents'],
            Resource: `arn:aws:logs:${this.region}:${this.account}:log-group:${LOG_GROUP_NAME}:*`,
            Condition: { StringEquals: { 'aws:SourceAccount': this.account } },
          },
        ],
      }),
    });
    const logging = new wafv2.CfnLoggingConfiguration(this, 'BlockedLogging', {
      resourceArn: webAcl.attrArn,
      logDestinationConfigs: [logGroupArn],
      redactedFields: [{ singleHeader: { Name: 'cookie' } }, { singleHeader: { Name: 'authorization' } }],
      loggingFilter: {
        DefaultBehavior: 'DROP',
        Filters: [
          {
            Behavior: 'KEEP',
            Requirement: 'MEETS_ANY',
            Conditions: [{ ActionCondition: { Action: 'BLOCK' } }],
          },
        ],
      },
    });
    logging.addResourceDependency(writePolicy);
  }

  private addAlarms(): void {
    const alarms = new Alarms(this);
    alarms.add('Blocked', {
      name: '攻撃のようなアクセスが急に増えています',
      description: '5分に300回以上、怪しいアクセスを断りました。断った分は投票に影響しません。',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/WAFV2',
        metricName: 'BlockedRequests',
        dimensionsMap: { WebACL: WEB_ACL_NAME, Rule: 'ALL' },
        statistic: 'Sum',
        period: cdk.Duration.minutes(5),
      }),
      threshold: 300,
    });

    // CloudFront の指標は us-east-1 にしか出ない。アプリを作ったあとにこのスタックを出し直すと付く
    const distributionId = edgeOutputs?.distributionId;
    if (!distributionId) return;
    alarms.add('SiteErrors', {
      name: 'サイトが開けない人がいます',
      description: '画面の表示や投票の5%以上が失敗する状態が、2分続きました。',
      metric: new cloudwatch.Metric({
        namespace: 'AWS/CloudFront',
        metricName: '5xxErrorRate',
        dimensionsMap: { DistributionId: distributionId, Region: 'Global' },
        statistic: 'Average',
        period: cdk.Duration.minutes(1),
      }),
      threshold: 5,
      evaluationPeriods: 2,
    });
  }
}
