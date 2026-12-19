import { defineBackend } from '@aws-amplify/backend';
import { RemovalPolicy } from 'aws-cdk-lib';
import { CfnStage, CorsHttpMethod, HttpApi, HttpIntegrationType, HttpMethod, HttpNoneAuthorizer, HttpRouteIntegration, IntegrationCredentials, PayloadFormatVersion, type HttpRouteIntegrationBindOptions, type HttpRouteIntegrationConfig } from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { PolicyStatement, Role, ServicePrincipal, type IRole } from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { giftConciergePath } from '../backend/src/concierge-contract.ts';
import { connectionDiscoverPath, connectionSearchPath, connectionsPath } from '../backend/src/connections-contract.ts';
import { messageInvitePath, messageInvitesPath, messageReadPath, messagesPath, messageThreadPath } from '../backend/src/direct-messages-contract.ts';
import { eventChatPath, eventDetailsPath, eventDrawPath, eventDropoutRequestPath, eventDropoutsPath, eventExclusionsPath, eventGiftsPath, eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventReadinessPath, eventRecipientPath, eventsApiName, eventsOwnerIndex, eventsPath, eventWishlistPath, invitationJoinPath, invitationPreviewPath, membersByEventIndex, participantApprovalPath } from '../backend/src/exchanges-contract.ts';
import { healthPath } from '../backend/src/health.ts';
import { championshipPath, championshipRoomPath, championshipRoomsPath } from '../backend/src/championship-contract.ts';
import { auth } from './auth/resource.ts';
import { apiFunction } from './functions/api/resource.ts';
import { storage } from './storage/resource.ts';

const backend = defineBackend({ auth, apiFunction, storage });

// The stock Lambda integration adds one resource-policy statement to the function for every route, and a Lambda
// policy is limited to 20 KB. With 40+ routes that limit is reached, so no further route can be added. Instead,
// API Gateway assumes this role to invoke the function, which needs no per-route statements at all.
class RoleLambdaIntegration extends HttpRouteIntegration {
  private readonly handler: IFunction;
  private readonly role: IRole;

  constructor(id: string, handler: IFunction, role: IRole) {
    super(id);
    this.handler = handler;
    this.role = role;
  }

  public bind(_options: HttpRouteIntegrationBindOptions): HttpRouteIntegrationConfig {
    return {
      type: HttpIntegrationType.AWS_PROXY,
      uri: this.handler.functionArn,
      payloadFormatVersion: PayloadFormatVersion.VERSION_2_0,
      credentials: IntegrationCredentials.fromRole(this.role),
    };
  }
}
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

const invokeRole = new Role(apiStack, 'ApiInvokeRole', { assumedBy: new ServicePrincipal('apigateway.amazonaws.com') });
invokeRole.addToPolicy(new PolicyStatement({
  actions: ['lambda:InvokeFunction'],
  resources: [backend.apiFunction.resources.lambda.functionArn, `${backend.apiFunction.resources.lambda.functionArn}:*`],
}));
const integration = new RoleLambdaIntegration('ApiIntegration', backend.apiFunction.resources.lambda, invokeRole);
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
httpApi.addRoutes({ path: eventExclusionsPath, methods: [HttpMethod.GET, HttpMethod.POST, HttpMethod.DELETE], integration });
httpApi.addRoutes({ path: eventDrawPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: eventRecipientPath, methods: [HttpMethod.GET], integration });
httpApi.addRoutes({ path: eventDropoutRequestPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: eventDropoutsPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: eventGiftsPath, methods: [HttpMethod.GET, HttpMethod.PUT], integration });
httpApi.addRoutes({ path: eventChatPath, methods: [HttpMethod.GET, HttpMethod.POST], integration });
httpApi.addRoutes({ path: championshipPath, methods: [HttpMethod.GET, HttpMethod.POST], integration });
httpApi.addRoutes({ path: championshipRoomsPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: championshipRoomPath, methods: [HttpMethod.GET, HttpMethod.POST], integration });
httpApi.addRoutes({ path: connectionsPath, methods: [HttpMethod.GET, HttpMethod.POST], integration });
httpApi.addRoutes({ path: connectionSearchPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: connectionDiscoverPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: messagesPath, methods: [HttpMethod.GET], integration });
httpApi.addRoutes({ path: messageThreadPath, methods: [HttpMethod.GET, HttpMethod.POST], integration });
httpApi.addRoutes({ path: messageReadPath, methods: [HttpMethod.PUT], integration });
httpApi.addRoutes({ path: messageInvitesPath, methods: [HttpMethod.POST], integration });
httpApi.addRoutes({ path: messageInvitePath, methods: [HttpMethod.POST], integration });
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
