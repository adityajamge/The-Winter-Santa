export const messagesPath = '/api/messages';
export const messageThreadPath = `${messagesPath}/{friendId}`;
export const messageReadPath = `${messageThreadPath}/read`;
export const messageInvitesPath = `${messageThreadPath}/invites`;
export const messageInvitePath = `${messageInvitesPath}/{inviteId}`;

export const directMessageLimits = { text: 500, pageSize: 40 } as const;

export type DirectInviteStatus = 'pending' | 'accepted' | 'declined' | 'unavailable';
// An event invitation sent as a chat message. eventId lets the sender, or the friend after accepting, open the event.
export type DirectInvite = { id: string; eventName: string; budget: number; drawDate: string; status: DirectInviteStatus; canRespond: boolean; eventId?: string };
export type DirectMessage = { id: string; text: string; sentAt: string; isYou: boolean; invite?: DirectInvite };
export type SendFriendInvite = { eventId: string };
export type InviteAction = 'accept' | 'decline';
export type InviteResponse = { action: InviteAction };
export type DirectConversation = { friendId: string; name: string; handle?: string; unread: number; lastMessage?: DirectMessage };
export type DirectThread = { friendId: string; name: string; handle?: string; messages: DirectMessage[]; before?: string };
export type SendDirectMessage = { requestId: string; text: string };
export type MarkDirectRead = { readThrough: string };
