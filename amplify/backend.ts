import { defineBackend } from '@aws-amplify/backend';
import { ArnFormat, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { CfnStage, CorsHttpMethod, HttpApi, HttpMethod, HttpNoneAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { giftConciergePath, novaMicroModelId, novaMicroProfileId, novaMicroProfileRegions } from '../backend/src/concierge-contract.ts';
import { eventDetailsPath, eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventReadinessPath, eventsApiName, eventsOwnerIndex, eventsPath, eventWishlistPath, invitationJoinPath, invitationPreviewPath, membersByEventIndex, participantApprovalPath } from '../backend/src/exchanges-contract.ts';
import { healthPath } from '../backend/src/health.ts';
import { auth } from './auth/resource.ts';
import { apiFunction } from './functions/api/resource.ts';
import { storage } from './storage/resource.ts';

const backend = defineBackend({ auth, apiFunction, storage });
backend.storage.resources.cfnResources.cfnBucket.publicAccessBlockConfiguration = {
  blockPublicAcls: true,
  blockPublicPolicy: true,
  ignorePublicAcls: true,
  restrictPublicBuckets: true,
};
const { cfnIdentityPool } = backend.auth.resources.cfnResources;
cfnIdentityPool.allowUnauthenticatedIdentities = false;

const apiStack = backend.createStack('Api');
const httpApi = new HttpApi(apiStack, 'HttpApi', {
  apiName: eventsApiName,
  defaultAuthorizer: new HttpUserPoolAuthorizer('CognitoAuthorizer', backend.auth.resources.userPool, {
    userPoolClients: [backend.auth.resources.userPoolClient],
  }),
  corsPreflight: {
    allowOrigins: ['*'],
    allowMethods: [CorsHttpMethod.GET, CorsHttpMethod.POST, CorsHttpMethod.PUT, CorsHttpMethod.DELETE],
    allowHeaders: ['authorization', 'content-type'],
  },
});

const integration = new HttpLambdaIntegration('ApiIntegration', backend.apiFunction.resources.lambda);
httpApi.addRoutes({
  path: healthPath,
  methods: [HttpMethod.GET],
  authorizer: new HttpNoneAuthorizer(),
  integration,
});
httpApi.addRoutes({
  path: eventsPath,
  methods: [HttpMethod.GET, HttpMethod.POST],
  integration,
});
httpApi.addRoutes({ path: eventDetailsPath, methods: [HttpMethod.GET], integration });
httpApi.addRoutes({ path: eventLifecyclePath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: eventWishlistPath, methods: [HttpMethod.GET, HttpMethod.PUT], integration });
httpApi.addRoutes({ path: eventReadinessPath, methods: [HttpMethod.PUT], integration });
const conciergeRoutes = httpApi.addRoutes({ path: giftConciergePath, methods: [HttpMethod.POST], integration });
const apiStage = httpApi.defaultStage?.node.defaultChild as CfnStage | undefined;
if (apiStage) {
  // RouteSettings is an untyped CloudFormation map; its nested keys are emitted as supplied.
  apiStage.routeSettings = { [`POST ${giftConciergePath}`]: { ThrottlingRateLimit: 2, ThrottlingBurstLimit: 5 } };
  apiStage.node.addDependency(...conciergeRoutes);
}
httpApi.addRoutes({ path: eventInvitationPath, methods: [HttpMethod.POST, HttpMethod.PUT, HttpMethod.DELETE], integration });
httpApi.addRoutes({ path: invitationJoinPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: eventParticipantsPath, methods: [HttpMethod.GET], integration });
httpApi.addRoutes({ path: eventParticipantPath, methods: [HttpMethod.DELETE], integration });
httpApi.addRoutes({ path: eventMembershipPath, methods: [HttpMethod.DELETE], integration });
httpApi.addRoutes({ path: participantApprovalPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({
  path: invitationPreviewPath, methods: [HttpMethod.POST], authorizer: new HttpNoneAuthorizer(), integration,
});

const storageStack = backend.createStack('Storage');
const table = new Table(storageStack, 'ApplicationTable', {
  partitionKey: { name: 'id', type: AttributeType.STRING },
  billingMode: BillingMode.PAY_PER_REQUEST,
  removalPolicy: RemovalPolicy.RETAIN,
});
table.addGlobalSecondaryIndex({
  indexName: eventsOwnerIndex,
  partitionKey: { name: 'eventOwnerId', type: AttributeType.STRING },
  sortKey: { name: 'createdAt', type: AttributeType.STRING },
});
table.addGlobalSecondaryIndex({
  indexName: membersByEventIndex,
  partitionKey: { name: 'eventKey', type: AttributeType.STRING },
  sortKey: { name: 'createdAt', type: AttributeType.STRING },
});
table.grant(backend.apiFunction.resources.lambda,
  'dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:Query', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem', 'dynamodb:ConditionCheckItem');
backend.apiFunction.addEnvironment('EVENTS_TABLE_NAME', table.tableName);
backend.apiFunction.addEnvironment('USER_POOL_ID', backend.auth.resources.userPool.userPoolId);
backend.auth.resources.userPool.grant(backend.apiFunction.resources.lambda, 'cognito-idp:ListUsers');

// Mumbai serves Nova Micro through the APAC inference profile. Allow only that profile and its verified model locations.
const lambda = backend.apiFunction.resources.lambda;
const lambdaStack = Stack.of(lambda);
const inferenceProfileArn = lambdaStack.formatArn({
  service: 'bedrock', resource: 'inference-profile', resourceName: novaMicroProfileId, arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
});
const modelArns = novaMicroProfileRegions.map((region) => lambdaStack.formatArn({
  service: 'bedrock', account: '', region, resource: 'foundation-model', resourceName: novaMicroModelId, arnFormat: ArnFormat.SLASH_RESOURCE_NAME,
}));
lambda.addToRolePolicy(new PolicyStatement({ actions: ['bedrock:InvokeModel'], resources: [inferenceProfileArn] }));
lambda.addToRolePolicy(new PolicyStatement({
  actions: ['bedrock:InvokeModel'], resources: modelArns, conditions: { ArnEquals: { 'bedrock:InferenceProfileArn': inferenceProfileArn } },
}));
backend.apiFunction.addEnvironment('BEDROCK_MODEL_ID', inferenceProfileArn);

backend.addOutput({
  custom: {
    API: {
      [eventsApiName]: {
        endpoint: httpApi.apiEndpoint,
        region: apiStack.region,
      },
    },
  },
});
