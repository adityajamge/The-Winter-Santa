export const eventsApiName = 'winterSanta';
export const eventsPath = '/api/events';
export const eventDetailsPath = `${eventsPath}/{eventId}`;
export const eventLifecyclePath = `${eventDetailsPath}/lifecycle`;
export const eventInvitationPath = `${eventDetailsPath}/invitation`;
export const eventParticipantsPath = `${eventDetailsPath}/participants`;
export const eventParticipantPath = `${eventParticipantsPath}/{participantId}`;
export const participantApprovalPath = `${eventParticipantPath}/approve`;
export const eventMembershipPath = `${eventDetailsPath}/membership`;
export const invitationPreviewPath = '/api/invitations/preview';
export const invitationJoinPath = '/api/invitations/join';
export const eventsOwnerIndex = 'EventsByOwner';
export const membersByEventIndex = 'MembersByEvent';

export type ExchangeInput = {
  name: string;
  budget: number;
  drawDate: string;
};

export type CreateExchangeRequest = ExchangeInput & { requestId: string };

export type EventStatus = 'scheduled' | 'active' | 'completed' | 'cancelled';
export type RegistrationState = 'open' | 'closed';
export type LifecycleAction = 'close-registration' | 'reopen-registration' | 'cancel' | 'complete';

export type ExchangeDetails = ExchangeInput & {
  id: string;
  participants: number;
  status: EventStatus;
  registrationState: RegistrationState;
  exclusions: number;
};

export type SavedExchange = ExchangeDetails & { isOrganizer: boolean };

export type Participant = {
  id: string;
  name: string;
  joinedAt: string;
  role: 'organizer' | 'participant';
  isYou: boolean;
  version?: string;
};

export type ParticipantRoster = {
  count: number;
  canManageMembership: boolean;
  participants: Participant[];
  removed: Participant[];
};

export type Invitation = { token: string; expiresAt: string };
export type InvitationPreview = ExchangeInput & Pick<Invitation, 'expiresAt'> & {
  registrationState: RegistrationState;
};

export function isInvitationToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
