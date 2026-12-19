export const connectionsPath = '/api/connections';
export const connectionSearchPath = `${connectionsPath}/search`;
export const connectionDiscoverPath = `${connectionsPath}/discover`;

export const connectionActions = ['request', 'accept', 'reject', 'cancel', 'remove', 'block', 'unblock', 'dismiss'] as const;
export type ConnectionAction = typeof connectionActions[number];
export type ConnectionStatus = 'none' | 'incoming' | 'outgoing' | 'connected' | 'ignored' | 'blocked';

export type Connection = {
  id: string;
  name: string;
  handle?: string;
  status: ConnectionStatus;
  revision?: string;
  updatedAt?: string;
};

export type ConnectionUpdate = { targetId: string; action: ConnectionAction; revision?: string };
