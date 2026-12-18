export const giftConciergePath = '/api/ai-gift-concierge';
export const novaMicroProfileId = 'apac.amazon.nova-micro-v1:0';
export const novaMicroModelId = 'amazon.nova-micro-v1:0';
export const novaMicroProfileRegions = [
  'ap-south-1', 'ap-southeast-1', 'ap-southeast-2', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3',
] as const;

export const giftConciergeLimits = {
  context: 200,
  budget: 1_000_000,
  ideas: 5,
  outputTokens: 500,
  perUserPerDay: 10,
  total: 1000,
} as const;

export const giftInterests = [
  'Art', 'Cooking', 'Cozy gifts', 'Cricket', 'Fashion', 'Fitness', 'Gaming', 'Home', 'Music', 'Outdoor', 'Reading', 'Tech', 'Travel',
] as const;

export type GiftRequest = { category: string; budget: number; context: string };
export type GiftIdea = { name: string; detail: string; price: number };
export type GiftResponse = { ideas: GiftIdea[]; source: 'ai' | 'cache' };
