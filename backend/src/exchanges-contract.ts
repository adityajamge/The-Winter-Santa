export const eventsApiName = 'winterSanta';
export const eventsPath = '/api/events';
export const eventsOwnerIndex = 'EventsByOwner';

export type ExchangeInput = {
  name: string;
  budget: number;
  drawDate: string;
};

export type CreateExchangeRequest = ExchangeInput & { requestId: string };

export type SavedExchange = ExchangeInput & {
  id: string;
  participants: number;
  status: 'scheduled' | 'active' | 'completed';
  exclusions: number;
  code: string;
};
