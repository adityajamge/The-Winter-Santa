import type {
  APIGatewayEventRequestContextJWTAuthorizer,
  APIGatewayEventRequestContextV2,
  APIGatewayProxyEventV2WithRequestContext,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { eventChatPath, eventDetailsPath, eventDrawPath, eventDropoutRequestPath, eventDropoutsPath, eventExclusionsPath, eventGiftsPath, eventInvitationPath, eventLifecyclePath, eventMembershipPath, eventParticipantPath, eventParticipantsPath, eventReadinessPath, eventRecipientPath, eventsPath, eventWishlistPath, invitationJoinPath, invitationPreviewPath, isInvitationToken, participantApprovalPath, type CreateExchangeRequest } from './exchanges-contract.ts';
import { createExchange, getExchange, listExchanges } from './exchanges.ts';
import { healthPath, healthResponse } from './health.ts';
import { issueInvitation, joinInvitation, previewInvitation, revokeInvitation } from './invitations.ts';
import { isLifecycleAction, updateLifecycle } from './lifecycle.ts';
import { changeMembership, listParticipants, type MembershipAction } from './participants.ts';
import { changeWishlist, getWishlist, parseWishlistDraft } from './wishlists.ts';
import { giftConciergePath } from './concierge-contract.ts';
import { generateGiftIdeas, parseGiftRequest } from './concierge.ts';
import { changeExclusion, getRecipient, listExclusions, parseExclusion, runDraw } from './draw.ts';
import { applyDropout, parseDropoutAction, requestDropout } from './dropouts.ts';
import { changeGiftStatus, getGiftProgress, parseGiftStatusUpdate } from './gifts.ts';
import { getEventChat, isChatChannel, isChatCursor, parseChatMessage, sendEventChat } from './chat.ts';
import { connectionDiscoverPath, connectionsPath, connectionSearchPath } from './connections-contract.ts';
import { messageInvitePath, messageInvitesPath, messageReadPath, messagesPath, messageThreadPath } from './direct-messages-contract.ts';
import { getDirectThread, isFriendId, listConversations, markDirectRead, parseDirectMessage, parseDirectRead, sendDirectMessage, sendFriendInvite } from './direct-messages.ts';
import { isInviteId, parseInviteAction, respondToInvite } from './friend-invites.ts';
import { discoverConnections, findConnection, listConnections, parseConnectionEmail, parseConnectionUpdate, parseDiscoveryQuery, updateConnection } from './connections.ts';
import { championshipPath, championshipRoomPath, championshipRoomsPath } from './championship-contract.ts';
import { changeChampionship, changeChampionshipRoom, createChampionshipRoom, getChampionship, getChampionshipRoom } from './championship.ts';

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
const membershipRoutes = new Map<string, MembershipAction>([
  [`DELETE ${eventMembershipPath}`, 'leave'], [`DELETE ${eventParticipantPath}`, 'remove'],
  [`POST ${participantApprovalPath}`, 'approve'],
]);
const privateRoutes = new Set([
  `GET ${eventsPath}`, `POST ${eventsPath}`, `GET ${eventDetailsPath}`,
  `POST ${eventInvitationPath}`, `PUT ${eventInvitationPath}`, `DELETE ${eventInvitationPath}`,
  `POST ${invitationJoinPath}`,
  `GET ${eventParticipantsPath}`, ...membershipRoutes.keys(),
  `POST ${eventLifecyclePath}`,
  `GET ${eventWishlistPath}`, `PUT ${eventWishlistPath}`, `PUT ${eventReadinessPath}`,
  `POST ${giftConciergePath}`,
  `GET ${eventExclusionsPath}`, `POST ${eventExclusionsPath}`, `DELETE ${eventExclusionsPath}`,
  `POST ${eventDrawPath}`, `GET ${eventRecipientPath}`,
  `POST ${eventDropoutRequestPath}`, `POST ${eventDropoutsPath}`,
  `GET ${eventGiftsPath}`, `PUT ${eventGiftsPath}`,
  `GET ${eventChatPath}`, `POST ${eventChatPath}`,
  `GET ${connectionsPath}`, `POST ${connectionsPath}`, `POST ${connectionSearchPath}`, `POST ${connectionDiscoverPath}`,
  `GET ${messagesPath}`, `GET ${messageThreadPath}`, `POST ${messageThreadPath}`, `PUT ${messageReadPath}`,
  `POST ${messageInvitesPath}`, `POST ${messageInvitePath}`,
  `GET ${championshipPath}`, `POST ${championshipPath}`, `POST ${championshipRoomsPath}`, `GET ${championshipRoomPath}`, `POST ${championshipRoomPath}`,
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
      return json(401, { message: 'Sign in to continue.' });
    }

    if (routeKey === `POST ${giftConciergePath}`) {
      const input = event.body && event.body.length <= 4096 ? parseGiftRequest(parseBody(event)) : undefined;
      if (!input) return json(400, { message: 'Choose a valid interest, enter a whole-rupee budget and keep context within 200 characters.' });
      const result = await generateGiftIdeas(userId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, result);
    }

    if (routeKey === `GET ${eventsPath}`) return json(200, { events: await listExchanges(userId) });
    if (routeKey === `GET ${connectionsPath}`) return json(200, { connections: await listConnections(userId) });
    if (routeKey === `POST ${connectionSearchPath}`) {
      const email = event.body && event.body.length <= 2048 ? parseConnectionEmail(parseBody(event)?.email) : undefined;
      if (!email) return json(400, { message: 'Enter a valid email address.' });
      return json(200, { connection: await findConnection(userId, email) });
    }
    if (routeKey === `POST ${connectionDiscoverPath}`) {
      const query = event.body && event.body.length <= 2048 ? parseDiscoveryQuery(parseBody(event)?.query) : undefined;
      if (!query) return json(400, { message: 'Enter at least two characters of a name or a valid email address.' });
      return json(200, { connections: await discoverConnections(userId, query) });
    }
    if (routeKey === `POST ${connectionsPath}`) {
      const input = event.body && event.body.length <= 2048 ? parseConnectionUpdate(parseBody(event)) : undefined;
      if (!input) return json(400, { message: 'Choose a valid connection and action.' });
      const result = await updateConnection(userId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { connection: result });
    }
    if (routeKey === `GET ${messagesPath}`) return json(200, { conversations: await listConversations(userId) });
    if ([`GET ${messageThreadPath}`, `POST ${messageThreadPath}`, `PUT ${messageReadPath}`, `POST ${messageInvitesPath}`, `POST ${messageInvitePath}`].includes(routeKey)) {
      const friendId = event.pathParameters?.friendId;
      if (!isFriendId(friendId)) return json(404, { message: 'This conversation is unavailable.' });
      if (routeKey === `POST ${messageInvitesPath}`) {
        const eventId = event.body && event.body.length <= 1024 ? parseBody(event)?.eventId : undefined;
        if (typeof eventId !== 'string' || !uuidPattern.test(eventId)) return json(400, { message: 'Choose an event to invite your friend to.' });
        const result = await sendFriendInvite(userId, friendId, eventId);
        return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(201, result);
      }
      if (routeKey === `POST ${messageInvitePath}`) {
        const inviteId = event.pathParameters?.inviteId;
        const action = event.body && event.body.length <= 1024 ? parseInviteAction(parseBody(event)) : undefined;
        if (!isInviteId(inviteId)) return json(404, { message: 'This invitation is unavailable.' });
        if (!action) return json(400, { message: 'Choose accept or decline.' });
        const result = await respondToInvite(userId, friendId, inviteId, action);
        return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, result);
      }
      if (routeKey === `GET ${messageThreadPath}`) {
        const { before } = event.queryStringParameters ?? {};
        if (before !== undefined && !isChatCursor(before)) return json(400, { message: 'Choose a valid message cursor.' });
        const result = await getDirectThread(userId, friendId, before);
        return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { thread: result });
      }
      if (routeKey === `POST ${messageThreadPath}`) {
        const input = event.body && event.body.length <= 4096 ? parseDirectMessage(parseBody(event)) : undefined;
        if (!input) return json(400, { message: 'Enter a message of up to 500 characters.' });
        const result = await sendDirectMessage(userId, friendId, input);
        return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(201, result);
      }
      const input = event.body && event.body.length <= 1024 ? parseDirectRead(parseBody(event)) : undefined;
      if (!input) return json(400, { message: 'Provide a valid message cursor.' });
      const result = await markDirectRead(userId, friendId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, result);
    }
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
    if (!uuidPattern.test(eventId) && !isInvitationToken(eventId)) return json(404, { message: 'Event not found.' });
    if ([`GET ${championshipPath}`, `POST ${championshipPath}`, `POST ${championshipRoomsPath}`, `GET ${championshipRoomPath}`, `POST ${championshipRoomPath}`].includes(routeKey)) {
      if (event.body && event.body.length > 16_384) return json(400, { message: 'Championship request is too large.' });
      const roomId = event.pathParameters?.roomId ?? '';
      const body = parseBody(event);
      const result = routeKey === `GET ${championshipPath}` ? await getChampionship(userId, eventId)
        : routeKey === `POST ${championshipPath}` ? await changeChampionship(userId, eventId, body)
        : routeKey === `POST ${championshipRoomsPath}` ? await createChampionshipRoom(userId, eventId, body)
        : routeKey === `GET ${championshipRoomPath}` ? await getChampionshipRoom(userId, eventId, roomId)
        : await changeChampionshipRoom(userId, eventId, roomId, body);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, result);
    }
    if (routeKey === `GET ${eventDetailsPath}`) {
      const exchange = await getExchange(userId, eventId);
      return exchange ? json(200, { event: exchange }) : json(404, { message: 'Event not found.' });
    }

    if (routeKey === `GET ${eventParticipantsPath}`) {
      const roster = await listParticipants(userId, eventId);
      return 'status' in roster ? json(roster.status, { message: roster.message }) : json(200, { roster });
    }

    if (routeKey === `GET ${eventRecipientPath}`) {
      const result = await getRecipient(userId, eventId);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { recipient: result });
    }
    if (routeKey === `POST ${eventDropoutRequestPath}`) {
      const result = await requestDropout(userId, eventId);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { request: result });
    }

    if (routeKey === `GET ${eventGiftsPath}`) {
      const result = await getGiftProgress(userId, eventId);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { progress: result });
    }
    if (routeKey === `GET ${eventChatPath}`) {
      const { channel, before } = event.queryStringParameters ?? {};
      if ((channel !== undefined && !isChatChannel(channel)) || (before !== undefined && (!channel || !isChatCursor(before)))) return json(400, { message: 'Choose a valid conversation and message cursor.' });
      const result = await getEventChat(userId, eventId, channel, before);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { chat: result });
    }
    if (routeKey === `POST ${eventChatPath}`) {
      const input = event.body && event.body.length <= 8192 ? parseChatMessage(parseBody(event)) : undefined;
      if (!input) return json(400, { message: 'Choose a conversation and enter a message of up to 500 characters.' });
      const result = await sendEventChat(userId, eventId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(201, result);
    }
    if (routeKey === `PUT ${eventGiftsPath}`) {
      const input = parseGiftStatusUpdate(parseBody(event));
      if (!input) return json(400, { message: 'Provide a valid gift status and current assignment and gift revisions.' });
      const result = await changeGiftStatus(userId, eventId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { progress: result });
    }

    if (routeKey === `GET ${eventWishlistPath}`) {
      const wishlist = await getWishlist(userId, eventId);
      return 'statusCode' in wishlist ? json(wishlist.statusCode, { message: wishlist.message }) : json(200, { wishlist });
    }

    if (routeKey === `PUT ${eventWishlistPath}` || routeKey === `PUT ${eventReadinessPath}`) {
      const body = parseBody(event);
      const revision = body?.revision;
      if (!body || (revision !== null && (typeof revision !== 'string' || !uuidPattern.test(revision)))) {
        return json(400, { message: 'A valid wishlist revision is required.' });
      }
      let change;
      if (routeKey === `PUT ${eventReadinessPath}`) {
        if (typeof body.ready !== 'boolean') return json(400, { message: 'Choose whether you are ready.' });
        change = { ready: body.ready };
      } else {
        const draft = parseWishlistDraft(body);
        if (!draft) return json(400, { message: 'Check the wishlist fields, estimated prices and product links.' });
        change = { draft };
      }
      const wishlist = await changeWishlist(userId, eventId, revision, change);
      return 'statusCode' in wishlist ? json(wishlist.statusCode, { message: wishlist.message }) : json(200, { wishlist });
    }

    const action = membershipRoutes.get(routeKey);
    if (action) {
      const target = action === 'leave' ? userId : event.pathParameters?.participantId;
      const version = parseBody(event)?.version;
      if (!target || !/^[a-zA-Z0-9._@+-]{1,128}$/.test(target) || typeof version !== 'string' || !version || version.length > 64) {
        return json(400, { message: 'A valid participant and membership version are required.' });
      }
      const error = await changeMembership(userId, eventId, target, version, action);
      return error ? json(error.status, { message: error.message }) : json(200, { updated: true });
    }

    if (!uuidPattern.test(eventId)) return json(404, { message: 'Event not found.' });
    if (routeKey === `POST ${eventDropoutsPath}`) {
      const input = parseDropoutAction(parseBody(event));
      if (!input) return json(400, { message: 'Choose a participant, action and current assignment version.' });
      const result = await applyDropout(userId, eventId, input);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message, ...(result.confirmation && { confirmation: result.confirmation }) }) : json(200, { event: result });
    }
    if (routeKey === `GET ${eventExclusionsPath}`) {
      const result = await listExclusions(userId, eventId);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { rules: result });
    }
    if (routeKey === `POST ${eventExclusionsPath}` || routeKey === `DELETE ${eventExclusionsPath}`) {
      const rule = parseExclusion(parseBody(event));
      if (!rule) return json(400, { message: 'Choose two different participants.' });
      const result = await changeExclusion(userId, eventId, rule, routeKey.startsWith('POST'));
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { rules: result });
    }
    if (routeKey === `POST ${eventDrawPath}`) {
      const result = await runDraw(userId, eventId);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { event: result });
    }
    if (routeKey === `POST ${eventLifecyclePath}`) {
      const action = parseBody(event)?.action;
      if (!isLifecycleAction(action)) return json(400, { message: 'Choose a valid event action.' });
      const result = await updateLifecycle(userId, eventId, action);
      return 'statusCode' in result ? json(result.statusCode, { message: result.message }) : json(200, { event: result });
    }
    if (routeKey === `DELETE ${eventInvitationPath}`) {
      const error = await revokeInvitation(userId, eventId);
      return error ? json(error.status, { message: error.message }) : json(200, { revoked: true });
    }

    const invitation = await issueInvitation(userId, eventId, routeKey === `PUT ${eventInvitationPath}`);
    return 'status' in invitation ? json(invitation.status, { message: invitation.message }) : json(200, { invitation });
  } catch (error) {
    console.error('Event request failed', { route: event.routeKey, error: error instanceof Error ? error.name : 'Unknown' });
    return json(503, { message: routeKey === `POST ${giftConciergePath}` ? 'Gift suggestions are temporarily unavailable. Try again shortly.' : 'Events are temporarily unavailable. Try again shortly.' });
  }
}
