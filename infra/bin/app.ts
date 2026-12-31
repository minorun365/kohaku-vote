#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { AppStack } from '../lib/app-stack.js';
import { config, edgeOutputs } from '../lib/config.js';
import { EdgeStack } from '../lib/edge-stack.js';

const { account } = config;
const app = new cdk.App();
cdk.Tags.of(app).add('Project', 'kohaku-vote');

new EdgeStack(app, 'KohakuEdge', { env: { account, region: 'us-east-1' } });
// 証明書ができるまでは、アプリのスタックを作れない
if (edgeOutputs) new AppStack(app, 'KohakuApp', { env: { account, region: 'ap-northeast-1' }, edge: edgeOutputs });
