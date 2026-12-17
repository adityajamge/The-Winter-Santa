export const eventsApiName = 'winterSanta';
export const eventsPath = '/api/events';
export const eventDetailsPath = `${eventsPath}/{eventId}`;
export const eventInvitationPath = `${eventDetailsPath}/invitation`;
export const invitationPreviewPath = '/api/invitations/preview';
export const invitationJoinPath = '/api/invitations/join';
export const eventsOwnerIndex = 'EventsByOwner';

export type ExchangeInput = {
  name: string;
  budget: number;
  drawDate: string;
};

export type CreateExchangeRequest = ExchangeInput & { requestId: string };

export type ExchangeDetails = ExchangeInput & {
  id: string;
  participants: number;
  status: 'scheduled' | 'active' | 'completed';
  exclusions: number;
};

export type SavedExchange = ExchangeDetails & { isOrganizer: boolean };

export type Invitation = { token: string; expiresAt: string };
export type InvitationPreview = ExchangeInput & Pick<Invitation, 'expiresAt'>;

export function isInvitationToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
