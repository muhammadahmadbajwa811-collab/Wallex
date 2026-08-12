export type SubscriptionPreset = {
  id: string;
  name: string;
  category: string;
  /** Short monogram for the chip */
  short: string;
  brandColor: string;
  suggestedDay?: number;
};

export const SUBSCRIPTION_PRESETS: SubscriptionPreset[] = [
  // Streaming / entertainment
  {
    id: 'netflix',
    name: 'Netflix',
    category: 'Entertainment',
    short: 'N',
    brandColor: '#E50914',
    suggestedDay: 1,
  },
  {
    id: 'spotify',
    name: 'Spotify',
    category: 'Entertainment',
    short: 'S',
    brandColor: '#1DB954',
    suggestedDay: 1,
  },
  {
    id: 'youtube-premium',
    name: 'YouTube Premium',
    category: 'Entertainment',
    short: 'YT',
    brandColor: '#FF0000',
    suggestedDay: 1,
  },
  {
    id: 'amazon-prime',
    name: 'Amazon Prime',
    category: 'Entertainment',
    short: 'AP',
    brandColor: '#00A8E1',
    suggestedDay: 1,
  },
  {
    id: 'disney-plus',
    name: 'Disney+',
    category: 'Entertainment',
    short: 'D+',
    brandColor: '#113CCF',
    suggestedDay: 1,
  },
  {
    id: 'apple-music',
    name: 'Apple Music',
    category: 'Entertainment',
    short: 'AM',
    brandColor: '#FC3C44',
    suggestedDay: 1,
  },
  {
    id: 'apple-tv',
    name: 'Apple TV+',
    category: 'Entertainment',
    short: 'TV',
    brandColor: '#000000',
    suggestedDay: 1,
  },
  // Productivity / cloud
  {
    id: 'chatgpt',
    name: 'ChatGPT Plus',
    category: 'Bills',
    short: 'GPT',
    brandColor: '#10A37F',
    suggestedDay: 1,
  },
  {
    id: 'microsoft-365',
    name: 'Microsoft 365',
    category: 'Bills',
    short: 'M365',
    brandColor: '#D83B01',
    suggestedDay: 1,
  },
  {
    id: 'google-one',
    name: 'Google One',
    category: 'Bills',
    short: 'G1',
    brandColor: '#4285F4',
    suggestedDay: 1,
  },
  {
    id: 'icloud',
    name: 'iCloud+',
    category: 'Bills',
    short: 'iC',
    brandColor: '#3693F8',
    suggestedDay: 1,
  },
  {
    id: 'canva',
    name: 'Canva Pro',
    category: 'Bills',
    short: 'C',
    brandColor: '#00C4CC',
    suggestedDay: 1,
  },
  {
    id: 'adobe',
    name: 'Adobe Creative Cloud',
    category: 'Bills',
    short: 'Ad',
    brandColor: '#FF0000',
    suggestedDay: 1,
  },
  // Lifestyle
  {
    id: 'uber-one',
    name: 'Uber One',
    category: 'Transport',
    short: 'U',
    brandColor: '#000000',
    suggestedDay: 1,
  },
  {
    id: 'careem-plus',
    name: 'Careem Plus',
    category: 'Transport',
    short: 'C+',
    brandColor: '#49C7A8',
    suggestedDay: 1,
  },
  {
    id: 'gym',
    name: 'Gym membership',
    category: 'Health',
    short: 'Gym',
    brandColor: '#2D6A4F',
    suggestedDay: 1,
  },
  {
    id: 'internet',
    name: 'Internet bill',
    category: 'Bills',
    short: 'Net',
    brandColor: '#3B82F6',
    suggestedDay: 1,
  },
];

export function presetAlreadyAdded(
  preset: SubscriptionPreset,
  rules: { title: string }[]
): boolean {
  const needle = preset.name.toLowerCase();
  return rules.some((r) => r.title.toLowerCase().includes(needle) || needle.includes(r.title.toLowerCase()));
}
