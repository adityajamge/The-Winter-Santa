import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { EventStatus, LifecycleAction, RegistrationState, SavedExchange } from './exchanges-contract.ts';
import { db, eventKey, exchangeForUser, getExchangeRecord, registrationStateOf, tableName, type ExchangeRecord } from './exchanges.ts';

const transitions: Record<LifecycleAction, {
  from: EventStatus;
  to: EventStatus;
  registrationState: RegistrationState;
  error: string;
}> = {
  'close-registration': { from: 'scheduled', to: 'scheduled', registrationState: 'closed', error: 'You can close registration only while the event is scheduled.' },
  'reopen-registration': { from: 'scheduled', to: 'scheduled', registrationState: 'open', error: 'You can reopen registration only while the event is scheduled.' },
  cancel: { from: 'scheduled', to: 'cancelled', registrationState: 'closed', error: 'You can cancel only a scheduled event.' },
  complete: { from: 'active', to: 'completed', registrationState: 'closed', error: 'You can complete the event after the Secret Santa draw has succeeded.' },
};

export function isLifecycleAction(action: unknown): action is LifecycleAction {
  return typeof action === 'string' && Object.hasOwn(transitions, action);
}

export async function updateLifecycle(ownerId: string, eventId: string, action: LifecycleAction): Promise<SavedExchange | { statusCode: 404 | 409; message: string }> {
  const { from, to, registrationState, error } = transitions[action];
  const id = eventKey(ownerId, eventId);
  try {
    const { Attributes } = await db.send(new UpdateCommand({
      TableName: tableName(), Key: { id },
      ConditionExpression: 'exchange.#status = :from',
      UpdateExpression: 'SET exchange.#status = :to, exchange.registrationState = :registration',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':from': from, ':to': to, ':registration': registrationState },
      ReturnValues: 'ALL_NEW',
    }));
    return exchangeForUser(Attributes as ExchangeRecord, ownerId);
  } catch (failure) {
    if (!(failure instanceof ConditionalCheckFailedException)) throw failure;
    const record = await getExchangeRecord(id);
    if (!record) return { statusCode: 404, message: 'Event not found.' };
    if (record.exchange.status === to && registrationStateOf(record) === registrationState) return exchangeForUser(record, ownerId);
    return { statusCode: 409, message: error };
  }
}
