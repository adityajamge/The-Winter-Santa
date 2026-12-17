import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, paginateQuery, PutCommand } from '@aws-sdk/lib-dynamodb';
import { eventsOwnerIndex, type CreateExchangeRequest, type SavedExchange } from './exchanges-contract.ts';

type ExchangeRecord = {
  id: string;
  eventOwnerId: string;
  createdAt: string;
  exchange: SavedExchange;
};

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

function tableName(): string {
  const name = process.env.EVENTS_TABLE_NAME;
  if (!name) throw new Error('EVENTS_TABLE_NAME is missing.');
  return name;
}

export async function listExchanges(ownerId: string): Promise<SavedExchange[]> {
  const exchanges: SavedExchange[] = [];
  const pages = paginateQuery({ client: db }, {
    TableName: tableName(),
    IndexName: eventsOwnerIndex,
    KeyConditionExpression: 'eventOwnerId = :owner',
    ExpressionAttributeValues: { ':owner': ownerId },
    ScanIndexForward: false,
  });

  for await (const page of pages) {
    for (const item of page.Items ?? []) {
      exchanges.push((item as ExchangeRecord).exchange);
    }
  }
  return exchanges;
}

export async function createExchange(ownerId: string, { requestId, name, budget, drawDate }: CreateExchangeRequest): Promise<SavedExchange | null> {
  const id = `EXCHANGE#${ownerId}#${requestId}`;
  const exchange: SavedExchange = {
    id: requestId, name, budget, drawDate,
    participants: 1, status: 'scheduled', exclusions: 0,
    code: requestId.slice(0, 8).toUpperCase(),
  };
  const table = tableName();

  try {
    await db.send(new PutCommand({
      TableName: table,
      Item: { id, eventOwnerId: ownerId, createdAt: new Date().toISOString(), exchange } satisfies ExchangeRecord,
      ConditionExpression: 'attribute_not_exists(id)',
    }));
    return exchange;
  } catch (error) {
    if (!(error instanceof ConditionalCheckFailedException)) throw error;
  }

  // A response may be lost after DynamoDB saves the event. Reuse that event when the form retries.
  const { Item } = await db.send(new GetCommand({ TableName: table, Key: { id }, ConsistentRead: true }));
  const previous = (Item as ExchangeRecord | undefined)?.exchange;
  return previous && previous.name === name && previous.budget === budget && previous.drawDate === drawDate ? previous : null;
}
