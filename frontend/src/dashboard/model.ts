import gifts from '../assets/event-gifts.jpg';
import cabin from '../assets/event-cabin.jpg';
import snowman from '../assets/event-snowman.jpg';

export const eventArtwork = [gifts, cabin, snowman];

export type Exchange = {
  id: string;
  name: string;
  participants: number;
  budget: number;
  drawDate: string;
  status: 'active' | 'scheduled' | 'completed';
  image: string;
  code: string;
  exclusions: number;
  recipient?: string;
};

export const initialEvents: Exchange[] = [
  { id: 'office', name: 'Office Secret Santa', participants: 12, budget: 500, drawDate: '2026-12-15', status: 'active', image: gifts, code: 'OFFICE', exclusions: 3, recipient: 'Rahul M.' },
  { id: 'family', name: 'Family Gift Exchange', participants: 8, budget: 1000, drawDate: '2026-12-20', status: 'scheduled', image: cabin, code: 'FAMILY', exclusions: 2 },
  { id: 'college', name: 'College Crew Santa', participants: 8, budget: 750, drawDate: '2026-12-12', status: 'completed', image: snowman, code: 'CREW26', exclusions: 1, recipient: 'Meera S.' },
];

export const demoInvite: Exchange = {
  id: 'winter-friends', name: 'Winter Friends Exchange', participants: 4, budget: 600,
  drawDate: '2026-12-22', status: 'scheduled', image: gifts, code: 'FROSTY', exclusions: 1,
};

export const wishlistKinds = ['Wish', 'Already own', 'Avoid'] as const;
export type WishlistItem = { id: string; name: string; kind: typeof wishlistKinds[number] };

export const initialWishlist: WishlistItem[] = [
  { id: '1', name: 'Dark chocolate', kind: 'Wish' },
  { id: '2', name: 'A good mystery novel', kind: 'Wish' },
  { id: '3', name: 'Forest-green stationery', kind: 'Wish' },
  { id: '4', name: 'A pocket sketchbook', kind: 'Wish' },
  { id: '5', name: 'Loose-leaf chai', kind: 'Wish' },
  { id: '6', name: 'A small desk plant', kind: 'Wish' },
  { id: '7', name: 'Warm wool socks', kind: 'Wish' },
  { id: '8', name: 'An enamel pin', kind: 'Wish' },
  { id: '9', name: 'Travel mug', kind: 'Already own' },
  { id: '10', name: 'Phone stand', kind: 'Already own' },
  { id: '11', name: 'Strong fragrances', kind: 'Avoid' },
  { id: '12', name: 'Milk chocolate', kind: 'Avoid' },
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
  { id: '2', sender: 'santa', text: 'I saw your wishlist too. Would a mystery or a cozy read be more your style?' },
];

export const deliveryStages = ['Preparing', 'Purchased', 'Wrapped', 'Dispatched', 'Delivered'] as const;
export type DeliveryStage = typeof deliveryStages[number];

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });

export const formatBudget = (amount: number) => currency.format(amount);
export const formatDrawDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00`));
