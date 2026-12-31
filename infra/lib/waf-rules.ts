// AWS WAF の規則を短く書くための関数
import type * as wafv2 from 'aws-cdk-lib/aws-wafv2';

type Statement = wafv2.CfnWebACL.StatementProperty;
type Rule = wafv2.CfnWebACL.RuleProperty;

export const visibility = (metricName: string): wafv2.CfnWebACL.VisibilityConfigProperty => ({
  cloudWatchMetricsEnabled: true,
  metricName,
  sampledRequestsEnabled: true,
});

type MatchOptions = { constraint?: 'EXACTLY' | 'STARTS_WITH' | 'CONTAINS'; ignoreCase?: boolean };

function byteMatch(
  fieldToMatch: wafv2.CfnWebACL.FieldToMatchProperty,
  searchString: string,
  { constraint = 'EXACTLY', ignoreCase = false }: MatchOptions = {},
): Statement {
  return {
    byteMatchStatement: {
      fieldToMatch,
      positionalConstraint: constraint,
      searchString,
      textTransformations: [{ priority: 0, type: ignoreCase ? 'LOWERCASE' : 'NONE' }],
    },
  };
}

export const methodIs = (method: string) => byteMatch({ method: {} }, method);
export const pathIs = (path: string) => byteMatch({ uriPath: {} }, path);
export const pathStartsWith = (path: string) => byteMatch({ uriPath: {} }, path, { constraint: 'STARTS_WITH' });
export const headerIs = (name: string, value: string) =>
  byteMatch({ singleHeader: { Name: name } }, value, { ignoreCase: true });
export const headerContains = (name: string, value: string) =>
  byteMatch({ singleHeader: { Name: name } }, value, { constraint: 'CONTAINS', ignoreCase: true });

export const and = (...statements: Statement[]): Statement => ({ andStatement: { statements } });
export const or = (...statements: Statement[]): Statement => ({ orStatement: { statements } });
export const not = (statement: Statement): Statement => ({ notStatement: { statement } });
export const fromIpSets = (...ipSets: wafv2.CfnIPSet[]): Statement =>
  or(...ipSets.map((ipSet) => ({ ipSetReferenceStatement: { arn: ipSet.attrArn } })));

/** 1つの IP から5分間に limit 回を超えた分が当たる */
export const moreThan = (limit: number, scopeDownStatement?: Statement): Statement => ({
  rateBasedStatement: { limit, evaluationWindowSec: 300, aggregateKeyType: 'IP', scopeDownStatement },
});

/** 断るときの返事。中身は Web ACL の customResponseBodies に置く */
export type RefusalBody = 'forbidden' | 'too_many';

export function blockRule(priority: number, name: string, body: RefusalBody, statement: Statement): Rule {
  const responseCode = body === 'too_many' ? 429 : 403;
  return {
    priority,
    name,
    statement,
    action: { block: { customResponse: { responseCode, customResponseBodyKey: body } } },
    visibilityConfig: visibility(name),
  };
}

export const managedRule = (priority: number, name: string): Rule => ({
  priority,
  name,
  statement: { managedRuleGroupStatement: { vendorName: 'AWS', name } },
  overrideAction: { none: {} },
  visibilityConfig: visibility(name),
});
