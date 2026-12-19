export const connectionsPath = '/api/connections';
export const connectionSearchPath = `${connectionsPath}/search`;

export const connectionActions = ['request', 'accept', 'reject', 'cancel', 'remove', 'block', 'unblock'] as const;
export type ConnectionAction = typeof connectionActions[number];
export type ConnectionStatus = 'none' | 'incoming' | 'outgoing' | 'connected' | 'blocked';

export type Connection = {
  id: string;
  name: string;
  status: ConnectionStatus;
  revision?: string;
  updatedAt?: string;
};

export type ConnectionUpdate = { targetId: string; action: ConnectionAction; revision?: string };
