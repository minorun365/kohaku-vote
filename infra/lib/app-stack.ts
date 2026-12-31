import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';
import { Alarms } from './alarms.js';
import { config, limits, type EdgeOutputs } from './config.js';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** /stage と /host を、それぞれの HTML へ割り振る */
const REWRITE_PAGES = `
function handler(event) {
  var request = event.request;
  if (request.uri === '/stage' || request.uri === '/host') request.uri += '.html';
  return request;
}`;

export class AppStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: cdk.StackProps & { edge: EdgeOutputs }) {
    super(scope, id, props);
    const table = this.createTable();
    const { api, logGroup } = this.createApi(table, props.edge);
    this.addAlarms(api, logGroup);
    this.createSite(api, props.edge);
  }

  private createTable(): dynamodb.Table {
    return new dynamodb.Table(this, 'Table', {
      tableName: 'kohaku-vote',
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      // 誤って消したり上書きしたりしても、35日以内なら秒単位で戻せる
      deletionProtection: true,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
    });
  }

  private createApi(table: dynamodb.Table, edge: EdgeOutputs) {
    const logGroup = new logs.LogGroup(this, 'ApiLogs', {
      logGroupName: '/aws/lambda/kohaku-vote-api',
      retention: logs.RetentionDays.SIX_MONTHS,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    const api = new lambda.Function(this, 'Api', {
      functionName: 'kohaku-vote-api',
      runtime: lambda.Runtime.NODEJS_26_X,
      architecture: lambda.Architecture.ARM_64,
      handler: 'index.handler',
      code: lambda.Code.fromAsset('dist/api'),
      memorySize: 1024,
      timeout: cdk.Duration.seconds(15),
      // 大量に送られても、同じアカウントのほかのアプリの枠を使い切らない
      reservedConcurrentExecutions: limits.concurrency,
      logGroup,
      environment: {
        TABLE: table.tableName,
        SITE_URL: `https://${config.domain}`,
        HASH_SALT: edge.hashSalt,
        HOST_KEY_HASH: edge.hostKeyHash,
        ...(config.votersPerNetwork ? { VOTERS_PER_NETWORK: config.votersPerNetwork } : {}),
      },
    });
    table.grant(
      api,
      'dynamodb:GetItem',
      'dynamodb:PutItem',
      'dynamodb:UpdateItem',
      'dynamodb:Query',
      'dynamodb:BatchWriteItem',
    );
    return { api, logGroup };
  }

  /** 知らせるのは、人が見に行く必要があるものだけにする */
  private addAlarms(api: lambda.Function, logGroup: logs.LogGroup): void {
    const alarms = new Alarms(this);
    const perMinute = { statistic: 'Sum', period: cdk.Duration.minutes(1) };
    const perFiveMinutes = { statistic: 'Sum', period: cdk.Duration.minutes(5) };
    const auditMetric = (name: string, condition: string) =>
      new logs.MetricFilter(this, name, {
        logGroup,
        metricNamespace: 'KohakuVote',
        metricName: name,
        metricValue: '1',
        filterPattern: logs.FilterPattern.literal(`{ $.audit = 1 && ${condition} }`),
      });

    alarms.add('ServerErrors', {
      name: '投票の処理が失敗しています',
      description: '1分に3回以上、投票や画面の更新が失敗しました。票が入らない人がいる可能性があります。',
      metric: auditMetric('ServerErrors', '$.status >= 500').metric(perMinute),
      threshold: 3,
    });
    alarms.add('LambdaErrors', {
      name: '投票の処理が途中で止まりました',
      description: '投票を処理するプログラムが、エラーか時間切れで終わりました。票が入らない人がいる可能性があります。',
      metric: api.metricErrors(perMinute),
      threshold: 1,
    });
    alarms.add('Throttles', {
      name: 'アクセスが集中して票が入りにくいです',
      description: '同時に処理できる上限に達しました。票が入らない人がいる可能性があります。',
      metric: api.metricThrottles(perMinute),
      threshold: 5,
    });
    alarms.add('HostKeyFailures', {
      name: '司会画面に入ろうとして何度も失敗した人がいます',
      description: '5分に10回以上、違う鍵で司会の操作が試されました。操作はすべて断っています。',
      metric: auditMetric('HostKeyFailures', '$.code = "key"').metric(perFiveMinutes),
      threshold: 10,
    });
    alarms.add('BallotsRefused', {
      name: '1つの回線から大量の票が来ています',
      description: '1つの回線の上限を超えた票を、5分に20回以上断りました。水増しか、同じWi-Fiに大勢いる会場です。',
      metric: auditMetric('BallotsRefused', '$.code = "per_network" && $.path = "/api/ballot"').metric(perFiveMinutes),
      threshold: 20,
    });
  }

  private createSite(api: lambda.Function, edge: EdgeOutputs): void {
    const bucket = new s3.Bucket(this, 'Web', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    const common = {
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      responseHeadersPolicy: this.createSecurityHeaders(),
    };
    // 関数 URL は、CloudFront の署名付きの呼び出しだけを受ける
    const functionUrl = api.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });
    const apiBehavior = {
      ...common,
      origin: origins.FunctionUrlOrigin.withOriginAccessControl(functionUrl),
      originRequestPolicy: new cloudfront.OriginRequestPolicy(this, 'ApiOriginRequest', {
        headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
          'Origin',
          'Content-Type',
          'CloudFront-Viewer-Address',
        ),
        queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.none(),
        cookieBehavior: cloudfront.OriginRequestCookieBehavior.none(),
      }),
    };

    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'kohaku-vote',
      defaultRootObject: 'index.html',
      domainNames: [config.domain],
      certificate: acm.Certificate.fromCertificateArn(this, 'Certificate', edge.certificateArn),
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      priceClass: cloudfront.PriceClass.PRICE_CLASS_200,
      webAclId: edge.webAclArn,
      defaultBehavior: {
        ...common,
        origin: origins.S3BucketOrigin.withOriginAccessControl(bucket),
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [
          {
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            function: new cloudfront.Function(this, 'RewritePages', {
              runtime: cloudfront.FunctionRuntime.JS_2_0,
              code: cloudfront.FunctionCode.fromInline(REWRITE_PAGES),
            }),
          },
        ],
      },
      additionalBehaviors: {
        '/api/state': { ...apiBehavior, cachePolicy: this.createOneSecondCache() },
        '/api/*': {
          ...apiBehavior,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        },
      },
    });

    new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [s3deploy.Source.asset('dist/web', { exclude: ['*.html'] })],
      destinationBucket: bucket,
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=3600')],
    });
    new s3deploy.BucketDeployment(this, 'DeployHtml', {
      sources: [s3deploy.Source.asset('dist/web', { exclude: ['*', '!*.html'] })],
      destinationBucket: bucket,
      prune: false,
      cacheControl: [s3deploy.CacheControl.fromString('no-cache')],
      distribution,
      distributionPaths: ['/*'],
    });
    new cdk.CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
  }

  /** 進行の問い合わせを CloudFront で1秒だけ持ち、視聴者が増えても Lambda の呼び出しを増やさない */
  private createOneSecondCache(): cloudfront.CachePolicy {
    return new cloudfront.CachePolicy(this, 'OneSecondCache', {
      minTtl: cdk.Duration.seconds(0),
      defaultTtl: cdk.Duration.seconds(1),
      maxTtl: cdk.Duration.seconds(1),
      queryStringBehavior: cloudfront.CacheQueryStringBehavior.allowList('r'),
      enableAcceptEncodingGzip: true,
      enableAcceptEncodingBrotli: true,
    });
  }

  private createSecurityHeaders(): cloudfront.ResponseHeadersPolicy {
    return new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        strictTransportSecurity: {
          accessControlMaxAge: cdk.Duration.days(365),
          includeSubdomains: false,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: cloudfront.HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
        contentSecurityPolicy: { contentSecurityPolicy: CONTENT_SECURITY_POLICY, override: true },
      },
    });
  }
}
