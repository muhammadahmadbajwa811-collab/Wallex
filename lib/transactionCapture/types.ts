export type ParsedDirection = 'expense' | 'income' | 'transfer' | 'atm' | 'unknown';

export type PaymentRail = 'raast' | 'ibft' | 'card' | 'atm' | 'wallet' | 'bank' | 'unknown';

export type CaptureSourceChannel = 'bank_app' | 'sms' | 'gmail';

export type CaptureMode = 'review' | 'auto';

export type CaptureStatus = 'pending' | 'confirmed' | 'dismissed' | 'auto_saved';

export type CustomCapturePackage = {
  packageName: string;
  label: string;
  accountId?: string;
};

export type CapturePrefs = {
  /** Master switch — user must also grant Notification access on Android. */
  enabled: boolean;
  /** review = always queue in Balance checks; auto = save high-confidence matched bank alerts */
  mode: CaptureMode;
  /** True when user hasn't narrowed built-in banks (listen to all known banks). */
  useAllBuiltInBanks?: boolean;
  /** Capture bank ids the user linked (see CAPTURE_BANKS). */
  linkedBankIds: string[];
  /** Explicit bankId -> Wallex accountId overrides. */
  bankAccountMap: Record<string, string>;
  /** Extra user-supplied Android package names outside the built-in bank registry. */
  customPackages: CustomCapturePackage[];
  /** Opt-in: detect bank transaction alerts arriving as Android SMS notifications. */
  captureSms: boolean;
  /** Opt-in: detect bank transaction alerts arriving as Gmail notifications. */
  captureGmail: boolean;
};

export type KeywordOverrides = {
  /** Built-in and custom category -> keyword lists. */
  category: Record<string, string[]>;
  /** Undefined = defaults; [] = explicitly cleared. */
  transfer?: string[];
  /** Undefined = defaults; [] = explicitly cleared. */
  atm?: string[];
};

export type CaptureParseBundle = {
  prefs: CapturePrefs;
  categoryKeywords: Record<string, string[]>;
  transferKeywords: string[];
  atmKeywords: string[];
  blockedKeywords: string[];
};

export type ParsedNotification = {
  amount: number | null;
  reportedBalance: number | null;
  feeAmount: number | null;
  currency: string | null;
  direction: ParsedDirection;
  rail: PaymentRail;
  category: string;
  /** Clean sender/receiver/merchant name extracted from the notification. */
  merchantHint: string | null;
  /** Optional counterparty bank/wallet extracted alongside counterparty name (e.g. "Meezan Bank"). */
  counterpartyBank?: string | null;
  /** Extracted bank reference / TID / Tx ID / STAN / RRN for cross-channel zero-duplicate matching. */
  txRef?: string | null;
  bankId: string | null;
  bankLabel: string | null;
  sourceChannel?: CaptureSourceChannel;
  confidence: number;
  blocked: boolean;
  blockReason?: string;
  reasons: string[];
  rawText: string;
};

export type CaptureQueueItem = {
  id: string;
  fingerprint: string;
  spillId?: string;
  sbnKey?: string;
  /** Exact epoch ms when the bank notification was posted on Android. */
  postTime: number;
  createdAt: string;
  packageName: string;
  sourceChannel?: CaptureSourceChannel;
  title: string;
  body: string;
  parsed: ParsedNotification;
  status: CaptureStatus;
  expenseId?: string;
  lastError?: string;
  suggestedAccountId?: string | null;
  suggestedToAccountId?: string | null;
  isSelfTransferCandidate?: boolean;
  /** Paired opposite-leg queue item ID when collapsed into a single self-transfer. */
  pairedItemId?: string | null;
  /** True when this bank is not yet added as a Wallex account. */
  needsAccountCreation?: boolean;
};

export type CaptureDiagnosticOutcome =
  | 'queued'
  | 'auto_saved'
  | 'blocked'
  | 'duplicate'
  | 'ignored'
  | 'error';

export type CaptureDiagnosticEvent = {
  id: string;
  at: number;
  packageName: string;
  sourceChannel?: CaptureSourceChannel;
  bankLabel: string | null;
  title: string;
  preview: string;
  outcome: CaptureDiagnosticOutcome;
  detail: string;
};
