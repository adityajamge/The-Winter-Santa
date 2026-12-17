import { defineBackend } from '@aws-amplify/backend';
import { RemovalPolicy } from 'aws-cdk-lib';
import { CorsHttpMethod, HttpApi, HttpMethod, HttpNoneAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { healthPath } from '../backend/src/health.ts';
import { auth } from './auth/resource.ts';
import { apiFunction } from './functions/api/resource.ts';

const backend = defineBackend({ auth, apiFunction });
const { cfnIdentityPool } = backend.auth.resources.cfnResources;
cfnIdentityPool.allowUnauthenticatedIdentities = false;

const apiStack = backend.createStack('Api');
const apiName = 'winterSanta';
const httpApi = new HttpApi(apiStack, 'HttpApi', {
  apiName,
  defaultAuthorizer: new HttpUserPoolAuthorizer('CognitoAuthorizer', backend.auth.resources.userPool, {
    userPoolClients: [backend.auth.resources.userPoolClient],
  }),
  corsPreflight: {
    allowOrigins: ['*'],
    allowMethods: [CorsHttpMethod.GET],
    allowHeaders: ['authorization', 'content-type'],
  },
});

httpApi.addRoutes({
  path: healthPath,
  methods: [HttpMethod.GET],
  authorizer: new HttpNoneAuthorizer(),
  integration: new HttpLambdaIntegration('ApiIntegration', backend.apiFunction.resources.lambda),
});

const storageStack = backend.createStack('Storage');
new Table(storageStack, 'ApplicationTable', {
  partitionKey: { name: 'id', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
  removalPolicy: RemovalPolicy.RETAIN,
});

backend.addOutput({
  custom: {
    API: {
      [apiName]: {
        endpoint: httpApi.apiEndpoint,
        region: apiStack.region,
      },
    },
  },
});
