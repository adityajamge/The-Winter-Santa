import { isInvitationToken } from '../../backend/src/exchanges-contract';

export function readInvitationToken(): string | undefined {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  return isInvitationToken(token) ? token : undefined;
}

export function invitationPath(token: string): string {
  return `/invite#${new URLSearchParams({ token })}`;
}

export function invitationAuthPath(token: string, mode: 'sign-in' | 'register'): string {
  return `/dashboard?auth=${mode}#${new URLSearchParams({ token })}`;
}

export function formatInvitationExpiry(expiresAt: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(expiresAt));
}

export function formatInvitationDrawDate(drawDate: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' }).format(new Date(`${drawDate}T12:00:00`));
}
