import { Amplify } from 'aws-amplify';
import { fetchAuthSession } from 'aws-amplify/auth';
import { eventsApiName, eventsPath, type CreateExchangeRequest, type SavedExchange } from '../../../backend/src/exchanges-contract';
import { eventArtwork, type Exchange } from './model';

async function requestEvents<T>(options: RequestInit): Promise<T> {
  const endpoint = Amplify.getConfig().API?.REST?.[eventsApiName]?.endpoint;
  if (!endpoint) throw new Error('The events API is unavailable.');

  const token = (await fetchAuthSession()).tokens?.accessToken;
  if (!token) throw new Error('Your session has expired. Sign in again.');

  const headers = new Headers({ Authorization: `Bearer ${token}` });
  if (options.body) headers.set('content-type', 'application/json');
  const response = await fetch(new URL(eventsPath, endpoint), { ...options, headers });

  if (response.status === 401 || response.status === 403) throw new Error('Sign in again to access your events.');
  if (response.status === 400 || response.status === 409) {
    const result: { message?: string } = await response.json();
    throw new Error(result.message || 'Check your event details and try again.');
  }
  if (!response.ok) throw new Error('Your events are temporarily unavailable. Try again shortly.');

  return response.json() as Promise<T>;
}

function withArtwork(event: SavedExchange): Exchange {
  const index = Number.parseInt(event.id[0], 16) % eventArtwork.length;
  return { ...event, image: eventArtwork[index] ?? eventArtwork[0] };
}

export async function loadEvents(signal: AbortSignal): Promise<Exchange[]> {
  const { events } = await requestEvents<{ events: SavedExchange[] }>({ signal });
  return events.map(withArtwork);
}

export async function saveEvent(input: CreateExchangeRequest): Promise<Exchange> {
  const { event } = await requestEvents<{ event: SavedExchange }>({ method: 'POST', body: JSON.stringify(input) });
  return withArtwork(event);
}
