import type {
  APIGatewayEventRequestContextJWTAuthorizer,
  APIGatewayEventRequestContextV2,
  APIGatewayProxyEventV2WithRequestContext,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { eventsPath, type CreateExchangeRequest } from './exchanges-contract.ts';
import { createExchange, listExchanges } from './exchanges.ts';
import { healthPath, healthResponse } from './health.ts';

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

function parseExchange(event: ApiEvent): CreateExchangeRequest | null {
  if (!event.body) return null;
  const body = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;

  const { requestId, name, budget, drawDate } = value as Partial<CreateExchangeRequest>;
  if (typeof requestId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/.test(requestId)) return null;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 70) return null;
  if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < 1 || budget > 1_000_000) return null;
  if (typeof drawDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(drawDate)) return null;
  const date = new Date(`${drawDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== drawDate) return null;

  return { requestId, name: name.trim(), budget, drawDate };
}

export async function handler(event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> {
  if (event.routeKey === `GET ${healthPath}`) return json(200, healthResponse);

  const list = event.routeKey === `GET ${eventsPath}`;
  const create = event.routeKey === `POST ${eventsPath}`;
  if (!list && !create) return json(404, { message: 'Route not found.' });

  const claims = event.requestContext.authorizer?.jwt.claims;
  const ownerId = claims?.sub;
  if (claims?.token_use !== 'access' || typeof ownerId !== 'string' || !ownerId) {
    return json(401, { message: 'Sign in to access your events.' });
  }

  try {
    if (list) return json(200, { events: await listExchanges(ownerId) });

    const input = parseExchange(event);
    if (!input) return json(400, { message: 'Enter an event name, a whole-rupee budget, and a valid draw date.' });

    const exchange = await createExchange(ownerId, input);
    return exchange ? json(201, { event: exchange }) : json(409, { message: 'This request already saved an event with different details.' });
  } catch (error) {
    console.error('Event request failed', { route: event.routeKey, error: error instanceof Error ? error.name : 'Unknown' });
    return json(503, { message: 'Events are temporarily unavailable. Try again shortly.' });
  }
}
