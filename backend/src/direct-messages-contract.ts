export const messagesPath = '/api/messages';
export const messageThreadPath = `${messagesPath}/{friendId}`;
export const messageReadPath = `${messageThreadPath}/read`;

export const directMessageLimits = { text: 500, pageSize: 40 } as const;

export type DirectMessage = { id: string; text: string; sentAt: string; isYou: boolean };
export type DirectConversation = { friendId: string; name: string; handle?: string; unread: number; lastMessage?: DirectMessage };
export type DirectThread = { friendId: string; name: string; handle?: string; messages: DirectMessage[]; before?: string };
export type SendDirectMessage = { requestId: string; text: string };
export type MarkDirectRead = { readThrough: string };
