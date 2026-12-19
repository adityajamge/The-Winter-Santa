import type { GiftNotice, GiftStatus, SavedExchange } from '../../../backend/src/exchanges-contract';
import gifts from '../assets/event-gifts.jpg';
import cabin from '../assets/event-cabin.jpg';
import snowman from '../assets/event-snowman.jpg';

export const eventArtwork = [gifts, cabin, snowman];

export type Exchange = SavedExchange & {
  image: string;
};

export const initialEvents: Exchange[] = [
  { id: 'office', name: 'Office Secret Santa', participants: 0, budget: 500, drawDate: '2026-12-15', status: 'active', registrationState: 'closed', image: gifts, isOrganizer: false, exclusions: 0 },
  { id: 'family', name: 'Family Gift Exchange', participants: 0, budget: 1000, drawDate: '2026-12-20', status: 'scheduled', registrationState: 'open', image: cabin, isOrganizer: false, exclusions: 0 },
  { id: 'college', name: 'College Crew Santa', participants: 0, budget: 750, drawDate: '2026-12-12', status: 'completed', registrationState: 'closed', image: snowman, isOrganizer: false, exclusions: 0 },
];

export const giftIdeas = [
  { name: 'Cricket ball keyring', category: 'Cricket', price: 199, detail: 'A small keepsake for someone who never misses a match.' },
  { name: 'Braided charging cable', category: 'Tech', price: 299, detail: 'Pick a connector that matches their everyday device.' },
  { name: 'Gaming desk mat', category: 'Gaming', price: 449, detail: 'An easy upgrade for a desk or gaming setup.' },
  { name: 'Pocket sketchbook set', category: 'Art', price: 379, detail: 'Paper and a graphite pencil for sketches on the go.' },
  { name: 'Mystery paperback', category: 'Reading', price: 349, detail: 'Choose a standalone title they can finish over the holidays.' },
  { name: 'Spiced chai sampler', category: 'Cozy gifts', price: 429, detail: 'A few winter blends for a quiet evening in.' },
  { name: 'Adjustable phone stand', category: 'Tech', price: 499, detail: 'Handy for video calls, recipes, and a tidier desk.' },
];

export type ChatMessage = { id: string; text: string; sender: 'santa' | 'you' };

export const initialMessages: ChatMessage[] = [
  { id: '1', sender: 'santa', text: 'Hi! Your Secret Santa here. Is there a colour you reach for most often?' },
  { id: '2', sender: 'santa', text: 'Would a mystery or a cozy read be more your style?' },
];

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

export const formatBudget = (amount: number) => currency.format(amount);
export const formatDrawDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00`));

export function formatGiftStatus(status: GiftStatus): string {
  return status[0] + status.slice(1).toLowerCase();
}

export function giftNoticeText(notice: GiftNotice): string {
  if (notice.kind === 'warning') return `A previous ${notice.direction} gift was ${notice.status.toLowerCase()} when assignments changed.`;
  if (notice.direction === 'outgoing') return 'Your recipient confirmed receipt of your gift.';
  return `Your incoming gift was ${notice.status.toLowerCase()}.`;
}
