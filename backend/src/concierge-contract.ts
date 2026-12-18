export const giftConciergePath = '/api/ai-gift-concierge';
export const groqGiftModel = 'openai/gpt-oss-20b';

export const giftConciergeLimits = {
  context: 200,
  budget: 1_000_000,
  ideas: 5,
  outputTokens: 500,
  perUserPerDay: 10,
  globalPerMinute: 4,
  globalPerDay: 90,
  total: 1000,
} as const;

export const giftInterests = [
  'Art', 'Cooking', 'Cozy gifts', 'Cricket', 'Fashion', 'Fitness', 'Gaming', 'Home', 'Music', 'Outdoor', 'Reading', 'Tech', 'Travel',
] as const;

export type GiftRequest = { category: string; budget: number; context: string };
export type GiftIdea = { name: string; detail: string; price: number };
export type GiftResponse = { ideas: GiftIdea[]; source: 'ai' | 'cache' };
