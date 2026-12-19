export const eventsApiName = 'winterSanta';
export const eventsPath = '/api/events';
export const eventDetailsPath = `${eventsPath}/{eventId}`;
export const eventLifecyclePath = `${eventDetailsPath}/lifecycle`;
export const eventWishlistPath = `${eventDetailsPath}/wishlist`;
export const eventReadinessPath = `${eventDetailsPath}/readiness`;
export const eventExclusionsPath = `${eventDetailsPath}/exclusions`;
export const eventDrawPath = `${eventDetailsPath}/draw`;
export const eventRecipientPath = `${eventDetailsPath}/recipient`;
export const eventDropoutRequestPath = `${eventDetailsPath}/dropout-request`;
export const eventDropoutsPath = `${eventDetailsPath}/dropouts`;
export const eventGiftsPath = `${eventDetailsPath}/gifts`;
export const eventChatPath = `${eventDetailsPath}/chat`;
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

export type AssignmentChangeNotice = { version: number; changedAt: string };
export type DropoutRequest = { id: string; requestedAt: string };
export type SavedExchange = ExchangeDetails & { isOrganizer: boolean; assignmentVersion?: number; recipientChange?: AssignmentChangeNotice; giftRevision?: number; giftNotices?: GiftNotice[]; championshipNotice?: import('./championship-contract.ts').ChampionshipNotice };

export type Participant = {
  id: string;
  name: string;
  joinedAt: string;
  role: 'organizer' | 'participant';
  isYou: boolean;
  ready: boolean;
  version?: string;
  dropoutRequest?: DropoutRequest;
};

export type ParticipantRoster = {
  count: number;
  readyCount: number;
  pendingCount: number;
  canManageMembership: boolean;
  assignmentVersion?: number;
  participants: Participant[];
  removed: Participant[];
};

export const wishlistPreferenceLevels = ['high', 'medium', 'low'] as const;
export const wishlistLimits = { items: 40, name: 120, description: 500, note: 1000, url: 2048, price: 1_000_000 };

export type WishlistItem = {
  id: string;
  name: string;
  description: string;
  estimatedPrice: number;
  productUrl?: string;
  preference: typeof wishlistPreferenceLevels[number];
};

export type WishlistDraft = {
  items: WishlistItem[];
  preferences: string;
  interests: string;
  avoid: string;
};

export type WishlistView = WishlistDraft & {
  budget: number;
  canEdit: boolean;
  ready: boolean;
  revision: string | null;
};

export type ExclusionRule = { firstId: string; secondId: string };
export type RecipientDetails = { name: string; budget: number; wishlist: WishlistDraft; assignmentVersion: number; recipientChange?: AssignmentChangeNotice };

export type DropoutAction = {
  participantId: string;
  membershipVersion: string;
  assignmentVersion: number;
  action: 'approve' | 'remove';
  requestId?: string;
  confirmGiftImpact?: { trackingRevision: number };
};

export type DropoutGiftConfirmation = { trackingRevision: number; affectedGifts: number };

export const giftStatuses = ['PENDING', 'PURCHASED', 'SHIPPED', 'RECEIVED'] as const;
export type GiftStatus = typeof giftStatuses[number];
export type GiftDirection = 'outgoing' | 'incoming';
export type GiftState = { status: GiftStatus; revision: number; updatedAt?: string };
export type GiftNotice = { kind: 'status' | 'warning'; direction: GiftDirection; status: GiftStatus; revision: number; occurredAt: string };
export type GiftHistoryEntry = { direction: GiftDirection; status: GiftStatus; updatedAt?: string; archivedAt: string; assignmentVersion: number };
export type GiftProgress = {
  assignmentVersion: number;
  trackingRevision: number;
  canEdit: boolean;
  outgoing: GiftState;
  incoming: GiftState;
  aggregate?: Record<GiftStatus, number> & { total: number };
  history: GiftHistoryEntry[];
  warnings: GiftNotice[];
};

export type GiftStatusUpdate = { direction: GiftDirection; status: Exclude<GiftStatus, 'PENDING'>; assignmentVersion: number; revision: number };

export const chatChannels = ['group', 'santa', 'recipient'] as const;
export type ChatChannel = typeof chatChannels[number];
export const chatLimits = { text: 500, pageSize: 40 } as const;
export type EventChatMessage = { id: string; text: string; sentAt: string; senderName: string; isYou: boolean };
export type EventChatThread = { channel: ChatChannel; title: string; description: string; messages: EventChatMessage[]; before?: string };
export type EventChat = { assignmentVersion?: number; canWrite: boolean; threads: EventChatThread[] };
export type SendChatMessage = { channel: ChatChannel; text: string; requestId: string; assignmentVersion?: number };
export type SentChatMessage = { channel: ChatChannel; assignmentVersion?: number; message: EventChatMessage };

export function hasWishlistContent({ items, preferences, interests, avoid }: WishlistDraft): boolean {
  return Boolean(items.length || preferences || interests || avoid);
}

export type Invitation = { token: string; expiresAt: string };
export type InvitationPreview = ExchangeInput & Pick<Invitation, 'expiresAt'> & {
  registrationState: RegistrationState;
};

export function isInvitationToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
