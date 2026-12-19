import { Amplify } from 'aws-amplify';
import { fetchAuthSession } from 'aws-amplify/auth';
import { eventsApiName, eventsPath, invitationJoinPath, invitationPreviewPath, type ChatChannel, type CreateExchangeRequest, type DropoutAction, type DropoutGiftConfirmation, type DropoutRequest, type EventChat, type ExclusionRule, type GiftProgress, type GiftStatusUpdate, type Invitation, type InvitationPreview, type LifecycleAction, type ParticipantRoster, type RecipientDetails, type SavedExchange, type SendChatMessage, type SentChatMessage, type WishlistDraft, type WishlistView } from '../../../backend/src/exchanges-contract';
import { eventArtwork, type Exchange } from './model';
import { giftConciergePath, type GiftRequest, type GiftResponse } from '../../../backend/src/concierge-contract';
import { messagesPath, type DirectConversation, type DirectInvite, type DirectMessage, type DirectThread, type InviteAction, type SendDirectMessage } from '../../../backend/src/direct-messages-contract';
import { connectionDiscoverPath, connectionSearchPath, connectionsPath, type Connection, type ConnectionUpdate } from '../../../backend/src/connections-contract';
import type { ChampionshipEvent, ChampionshipRoomView, ChampionshipView } from '../../../backend/src/championship-contract';

export class EventsApiError extends Error {
  constructor(readonly status: number, message: string, readonly confirmation?: DropoutGiftConfirmation) {
    super(message);
  }
}

async function requestEvents<T>(path: string, options: RequestInit, requiresAuth = true): Promise<T> {
  const endpoint = Amplify.getConfig().API?.REST?.[eventsApiName]?.endpoint;
  if (!endpoint) throw new Error('The events API is unavailable.');

  const headers = new Headers();
  if (requiresAuth) {
    const session = await fetchAuthSession().catch(() => undefined);
    const token = session?.tokens?.accessToken;
    if (!token) throw new EventsApiError(401, 'Your session has expired. Sign in again.');
    headers.set('authorization', `Bearer ${token}`);
  }
  if (options.body) headers.set('content-type', 'application/json');
  const response = await fetch(new URL(path, endpoint), { ...options, headers });

  if (response.status === 401) {
    throw new EventsApiError(response.status, 'Sign in again to access your events.');
  }
  if (!response.ok) {
    const result: { message?: string; confirmation?: DropoutGiftConfirmation } | null = await response.json().catch(() => null);
    throw new EventsApiError(response.status, result?.message || 'Your events are temporarily unavailable. Try again shortly.', result?.confirmation);
  }

  return response.json() as Promise<T>;
}

function withArtwork(event: SavedExchange): Exchange {
  const index = Number.parseInt(event.id[0], 16) % eventArtwork.length;
  const registrationState = event.status === 'scheduled' ? event.registrationState ?? 'open' : 'closed';
  return { ...event, registrationState, image: eventArtwork[index] ?? eventArtwork[0] };
}

const championshipUrl = (eventId: string) => `${eventsPath}/${encodeURIComponent(eventId)}/championship`;
export async function loadChampionship(eventId: string, signal?: AbortSignal) {
  return (await requestEvents<{ championship: ChampionshipView | null }>(championshipUrl(eventId), { signal })).championship;
}
export async function updateChampionship(eventId: string, body: object) {
  return (await requestEvents<{ championship: ChampionshipView }>(championshipUrl(eventId), { method: 'POST', body: JSON.stringify(body) })).championship;
}
export async function createChampionshipRoom(eventId: string, body: object) {
  return (await requestEvents<{ room: ChampionshipRoomView }>(`${championshipUrl(eventId)}/rooms`, { method: 'POST', body: JSON.stringify(body) })).room;
}
export async function loadChampionshipRoom(eventId: string, roomId: string, signal?: AbortSignal) {
  return (await requestEvents<{ room: ChampionshipRoomView }>(`${championshipUrl(eventId)}/rooms/${encodeURIComponent(roomId)}`, { signal })).room;
}
export async function updateChampionshipRoom(eventId: string, roomId: string, body: object) {
  return (await requestEvents<{ room: ChampionshipRoomView }>(`${championshipUrl(eventId)}/rooms/${encodeURIComponent(roomId)}`, { method: 'POST', body: JSON.stringify(body) })).room;
}

export async function subscribeLocalChampionship(eventId: string, signal: AbortSignal, onEvent: (event: ChampionshipEvent) => void) {
  const endpoint = Amplify.getConfig().API?.REST?.[eventsApiName]?.endpoint;
  if (!endpoint) return;
  const url = new URL('/_winter_local/championship-events', endpoint);
  if (url.origin !== window.location.origin || url.hostname !== '127.0.0.1') return;
  url.searchParams.set('eventId', eventId);
  const token = (await fetchAuthSession()).tokens?.accessToken;
  if (!token) return;
  const response = await fetch(url, { signal, headers: { authorization: `Bearer ${token}` } });
  if (!response.ok || !response.body) throw new Error('Live connection unavailable.');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let end = buffer.indexOf('\n\n');
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)) as ChampionshipEvent);
        end = buffer.indexOf('\n\n');
      }
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

export function requestGiftIdeas(input: GiftRequest): Promise<GiftResponse> {
  return requestEvents<GiftResponse>(giftConciergePath, { method: 'POST', body: JSON.stringify(input) });
}

export async function loadEvents(signal: AbortSignal): Promise<Exchange[]> {
  const { events } = await requestEvents<{ events: SavedExchange[] }>(eventsPath, { signal });
  return events.map(withArtwork);
}

export async function saveEvent(input: CreateExchangeRequest): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>(eventsPath, { method: 'POST', body: JSON.stringify(input) });
  return withArtwork(event);
}

export async function loadEvent(id: string, signal: AbortSignal): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>(`${eventsPath}/${encodeURIComponent(id)}`, { signal });
  return withArtwork(event);
}

export async function loadParticipants(id: string, signal: AbortSignal): Promise<ParticipantRoster> {
  const { roster } = await requestEvents<{ roster: ParticipantRoster }>(`${eventsPath}/${encodeURIComponent(id)}/participants`, { signal });
  return { ...roster, readyCount: roster.readyCount ?? 0, pendingCount: roster.pendingCount ?? roster.count };
}

export async function loadExclusions(id: string, signal: AbortSignal): Promise<ExclusionRule[]> {
  const { rules } = await requestEvents<{ rules: ExclusionRule[] }>(`${eventsPath}/${encodeURIComponent(id)}/exclusions`, { signal });
  return rules;
}

export async function changeExclusion(id: string, rule: ExclusionRule, add: boolean): Promise<ExclusionRule[]> {
  const { rules } = await requestEvents<{ rules: ExclusionRule[] }>(`${eventsPath}/${encodeURIComponent(id)}/exclusions`, {
    method: add ? 'POST' : 'DELETE', body: JSON.stringify(rule),
  });
  return rules;
}

export async function runSecretSantaDraw(id: string): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>(`${eventsPath}/${encodeURIComponent(id)}/draw`, { method: 'POST' });
  return withArtwork(event);
}

export async function loadRecipient(id: string, signal: AbortSignal): Promise<RecipientDetails> {
  const { recipient } = await requestEvents<{ recipient: RecipientDetails }>(`${eventsPath}/${encodeURIComponent(id)}/recipient`, { signal });
  return recipient;
}

export async function loadGiftProgress(id: string, signal: AbortSignal): Promise<GiftProgress> {
  const { progress } = await requestEvents<{ progress: GiftProgress }>(`${eventsPath}/${encodeURIComponent(id)}/gifts`, { signal });
  return progress;
}

export async function updateGiftStatus(id: string, input: GiftStatusUpdate): Promise<GiftProgress> {
  const { progress } = await requestEvents<{ progress: GiftProgress }>(`${eventsPath}/${encodeURIComponent(id)}/gifts`, { method: 'PUT', body: JSON.stringify(input) });
  return progress;
}

export async function loadEventChat(id: string, signal: AbortSignal, page?: { channel: ChatChannel; before: string }): Promise<EventChat> {
  const query = page ? `?${new URLSearchParams(page)}` : '';
  const { chat } = await requestEvents<{ chat: EventChat }>(`${eventsPath}/${encodeURIComponent(id)}/chat${query}`, { signal });
  return chat;
}

export function sendChatMessage(id: string, input: SendChatMessage): Promise<SentChatMessage> {
  return requestEvents(`${eventsPath}/${encodeURIComponent(id)}/chat`, { method: 'POST', body: JSON.stringify(input) });
}

export async function loadConnections(signal: AbortSignal): Promise<Connection[]> {
  const { connections } = await requestEvents<{ connections: Connection[] }>(connectionsPath, { signal });
  return connections;
}

export async function searchConnection(email: string): Promise<Connection | null> {
  const { connection } = await requestEvents<{ connection: Connection | null }>(connectionSearchPath, { method: 'POST', body: JSON.stringify({ email }) });
  return connection;
}

export async function discoverPeople(query: string): Promise<Connection[]> {
  const { connections } = await requestEvents<{ connections: Connection[] }>(connectionDiscoverPath, { method: 'POST', body: JSON.stringify({ query }) });
  return connections;
}

export async function changeConnection(input: ConnectionUpdate): Promise<Connection> {
  const { connection } = await requestEvents<{ connection: Connection }>(connectionsPath, { method: 'POST', body: JSON.stringify(input) });
  return connection;
}

export async function loadConversations(signal: AbortSignal): Promise<DirectConversation[]> {
  const { conversations } = await requestEvents<{ conversations: DirectConversation[] }>(messagesPath, { signal });
  return conversations;
}

export async function loadDirectThread(friendId: string, signal: AbortSignal, before?: string): Promise<DirectThread> {
  const query = before ? `?${new URLSearchParams({ before })}` : '';
  const { thread } = await requestEvents<{ thread: DirectThread }>(`${messagesPath}/${encodeURIComponent(friendId)}${query}`, { signal });
  return thread;
}

export async function sendDirectMessage(friendId: string, input: SendDirectMessage): Promise<DirectMessage> {
  const { message } = await requestEvents<{ message: DirectMessage }>(`${messagesPath}/${encodeURIComponent(friendId)}`, { method: 'POST', body: JSON.stringify(input) });
  return message;
}

export async function sendFriendInvite(friendId: string, eventId: string): Promise<DirectMessage> {
  const { message } = await requestEvents<{ message: DirectMessage }>(`${messagesPath}/${encodeURIComponent(friendId)}/invites`, { method: 'POST', body: JSON.stringify({ eventId }) });
  return message;
}

export async function respondToFriendInvite(friendId: string, inviteId: string, action: InviteAction): Promise<DirectInvite> {
  const { invite } = await requestEvents<{ invite: DirectInvite }>(`${messagesPath}/${encodeURIComponent(friendId)}/invites/${encodeURIComponent(inviteId)}`, { method: 'POST', body: JSON.stringify({ action }) });
  return invite;
}

export async function markDirectRead(friendId: string, readThrough: string): Promise<void> {
  await requestEvents<{ readThrough: string }>(`${messagesPath}/${encodeURIComponent(friendId)}/read`, { method: 'PUT', body: JSON.stringify({ readThrough }) });
}

export async function requestWithdrawal(id: string): Promise<DropoutRequest> {
  const { request } = await requestEvents<{ request: DropoutRequest }>(`${eventsPath}/${encodeURIComponent(id)}/dropout-request`, { method: 'POST' });
  return request;
}

export async function applyDropout(id: string, input: DropoutAction): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>(`${eventsPath}/${encodeURIComponent(id)}/dropouts`, { method: 'POST', body: JSON.stringify(input) });
  return withArtwork(event);
}

export async function loadWishlist(id: string, signal: AbortSignal): Promise<WishlistView> {
  const { wishlist } = await requestEvents<{ wishlist: WishlistView }>(`${eventsPath}/${encodeURIComponent(id)}/wishlist`, { signal });
  return wishlist;
}

export async function saveWishlist(id: string, revision: string | null, draft: WishlistDraft): Promise<WishlistView> {
  const { wishlist } = await requestEvents<{ wishlist: WishlistView }>(`${eventsPath}/${encodeURIComponent(id)}/wishlist`, {
    method: 'PUT', body: JSON.stringify({ revision, ...draft }),
  });
  return wishlist;
}

export async function setWishlistReadiness(id: string, revision: string | null, ready: boolean): Promise<WishlistView> {
  const { wishlist } = await requestEvents<{ wishlist: WishlistView }>(`${eventsPath}/${encodeURIComponent(id)}/readiness`, {
    method: 'PUT', body: JSON.stringify({ revision, ready }),
  });
  return wishlist;
}

export async function updateLifecycle(id: string, action: LifecycleAction): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>(`${eventsPath}/${encodeURIComponent(id)}/lifecycle`, {
    method: 'POST', body: JSON.stringify({ action }),
  });
  return withArtwork(event);
}

export async function changeMembership(id: string, participantId: string, version: string, action: 'remove' | 'leave' | 'approve'): Promise<void> {
  const eventPath = `${eventsPath}/${encodeURIComponent(id)}`;
  const memberPath = `${eventPath}/participants/${encodeURIComponent(participantId)}`;
  const path = action === 'leave' ? `${eventPath}/membership` : action === 'approve' ? `${memberPath}/approve` : memberPath;
  await requestEvents(path, { method: action === 'approve' ? 'POST' : 'DELETE', body: JSON.stringify({ version }) });
}

export async function issueInvitation(id: string, regenerate: boolean, signal?: AbortSignal): Promise<Invitation> {
  const { invitation } = await requestEvents<{ invitation: Invitation }>(`${eventsPath}/${encodeURIComponent(id)}/invitation`, {
    method: regenerate ? 'PUT' : 'POST', signal,
  });
  return invitation;
}

export async function revokeInvitation(id: string): Promise<void> {
  await requestEvents(`${eventsPath}/${encodeURIComponent(id)}/invitation`, { method: 'DELETE' });
}

export async function loadInvitation(token: string, signal: AbortSignal): Promise<InvitationPreview> {
  const { invitation } = await requestEvents<{ invitation: InvitationPreview }>(invitationPreviewPath, {
    method: 'POST', body: JSON.stringify({ token }), signal,
  }, false);
  return { ...invitation, registrationState: invitation.registrationState ?? 'open' };
}

export async function joinInvitation(token: string): Promise<string> {
  const { eventId } = await requestEvents<{ eventId: string }>(invitationJoinPath, { method: 'POST', body: JSON.stringify({ token }) });
  return eventId;
}
