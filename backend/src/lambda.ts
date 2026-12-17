import type {
  APIGatewayEventRequestContextJWTAuthorizer,
  APIGatewayEventRequestContextV2,
  APIGatewayProxyEventV2WithRequestContext,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { eventDetailsPath, eventInvitationPath, eventsPath, invitationJoinPath, invitationPreviewPath, isInvitationToken, type CreateExchangeRequest } from './exchanges-contract.ts';
import { createExchange, getExchange, listExchanges } from './exchanges.ts';
import { healthPath, healthResponse } from './health.ts';
import { issueInvitation, joinInvitation, previewInvitation, revokeInvitation } from './invitations.ts';

type ApiEvent = APIGatewayProxyEventV2WithRequestContext<APIGatewayEventRequestContextV2 & {
  authorizer?: APIGatewayEventRequestContextJWTAuthorizer;
}>;

function json(statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  };
}

const uuidPattern = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;
const privateRoutes = new Set([
  `GET ${eventsPath}`, `POST ${eventsPath}`, `GET ${eventDetailsPath}`,
  `POST ${eventInvitationPath}`, `PUT ${eventInvitationPath}`, `DELETE ${eventInvitationPath}`,
  `POST ${invitationJoinPath}`,
]);

function parseBody(event: ApiEvent): Record<string, unknown> | null {
  if (!event.body) return null;
  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function parseExchange(body: Record<string, unknown> | null): CreateExchangeRequest | null {
  const { requestId, name, budget, drawDate } = body ?? {};
  if (typeof requestId !== 'string' || !uuidPattern.test(requestId)) return null;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 70) return null;
  if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < 1 || budget > 1_000_000) return null;
  if (typeof drawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) return null;
  const date = new Date(`${drawDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== drawDate) return null;

  return { requestId, name: name.trim(), budget, drawDate };
}

export async function handler(event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> {
  const { routeKey } = event;
  if (routeKey === `GET ${healthPath}`) return json(200, healthResponse);

  try {
    if (routeKey === `POST ${invitationPreviewPath}`) {
      const token = parseBody(event)?.token;
      if (!isInvitationToken(token)) return json(404, { message: 'This invitation link is invalid.' });
      const invitation = await previewInvitation(token);
      return 'status' in invitation ? json(invitation.status, { message: invitation.message }) : json(200, { invitation });
    }

    if (!privateRoutes.has(routeKey)) return json(404, { message: 'Route not found.' });
    const claims = event.requestContext.authorizer?.jwt.claims;
    const userId = claims?.sub;
    if (claims?.token_use !== 'access' || typeof userId !== 'string' || !userId) {
      return json(401, { message: 'Sign in to access your events.' });
    }

    if (routeKey === `GET ${eventsPath}`) return json(200, { events: await listExchanges(userId) });
    if (routeKey === `POST ${eventsPath}`) {
      const input = parseExchange(parseBody(event));
      if (!input) return json(400, { message: 'Enter an event name, a whole-rupee budget, and a valid draw date.' });
      const exchange = await createExchange(userId, input);
      return exchange ? json(201, { event: exchange }) : json(409, { message: 'This request already saved an event with different details.' });
    }

    if (routeKey === `POST ${invitationJoinPath}`) {
      const token = parseBody(event)?.token;
      if (!isInvitationToken(token)) return json(404, { message: 'This invitation link is invalid.' });
      const result = await joinInvitation(userId, token);
      return 'status' in result ? json(result.status, { message: result.message }) : json(200, result);
    }

    const eventId = event.pathParameters?.eventId ?? '';
    if (routeKey === `GET ${eventDetailsPath}`) {
      const exchange = (uuidPattern.test(eventId) || isInvitationToken(eventId)) && await getExchange(userId, eventId);
      return exchange ? json(200, { event: exchange }) : json(404, { message: 'Event not found.' });
    }

    if (!uuidPattern.test(eventId)) return json(404, { message: 'Event not found.' });
    if (routeKey === `DELETE ${eventInvitationPath}`) {
      const error = await revokeInvitation(userId, eventId);
      return error ? json(error.status, { message: error.message }) : json(200, { revoked: true });
    }

    const invitation = await issueInvitation(userId, eventId, routeKey === `PUT ${eventInvitationPath}`);
    return 'status' in invitation ? json(invitation.status, { message: invitation.message }) : json(200, { invitation });
  } catch (error) {
    console.error('Event request failed', { route: event.routeKey, error: error instanceof Error ? error.name : 'Unknown' });
    return json(503, { message: 'Events are temporarily unavailable. Try again shortly.' });
  }
}
