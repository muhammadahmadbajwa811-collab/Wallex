# Wallex Transaction Capture v2 (Bank Notification Auto-Entry)

## Architecture Overview
- **Native Kotlin Listener (`modules/bank-capture/`):**
  - `NativeCaptureConfigStore` stores the user's `enabled` flag and `allowedPackages` set synchronously via `.commit()`.
  - `NotificationSpillStore` implements a durable **two-phase ACK** queue: every bank notification is written to SharedPreferences before emitting to JS and is only removed after JS explicitly calls `ackPendingNotifications(spillIds)`.
  - `TransactionNotificationListener` filters out ongoing notifications and Android `FLAG_GROUP_SUMMARY` banners, extracts `EXTRA_TITLE_BIG` / `EXTRA_BIG_TEXT` / `EXTRA_TEXT` / `EXTRA_TEXT_LINES` (InboxStyle), tracks live `isServiceBound` state, and calls `requestRebind()` on unexpected OS unbind.
  - `BankCaptureModule` uses Expo SDK 57 `OnStartObserving("onBankNotification")` / `OnStopObserving("onBankNotification")` so events are never dropped on startup, exposes `getListenerHealth()`, `getInstalledPackages()`, and `scanActiveNotifications()`, and keeps Play Protect hygiene (`exported="false"`, no `QUERY_ALL_PACKAGES`, no `READ_SMS`, no `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`).
- **Pure Word-Boundary Parser (`lib/transactionCapture/parser.ts`):**
  - Word-boundary matching prevents short keywords from matching inside unrelated words.
  - Strips bank sender aliases and balance clauses before category matching.
  - Separates **transaction amount**, **reported balance** (ignored for spend), and **fee/tax** (`fee_amount`).
  - Decouples payment rail (`Raast`, `IBFT`, `Card`, `ATM`) from spending category and detects opposite-bank **self-transfer** candidates within ±3 minutes.
- **Durable Queue, Deduplication & Apply (`lib/transactionCapture/{dedupe,store,prefs,apply,index}.ts`):**
  - 7-day 2-minute-bucket fingerprint deduplication prevents OEM re-post duplicates and never resurrects resolved items.
  - Immediate serialized `writeChain` persistence, per-item confirm mutex lock, exact bank `postTime` timestamps, and strict per-user cache isolation wired into `lib/clientMode.ts` and `lib/eraseData.ts`.

## Screens in Wallex
- **Settings → Transaction capture:** Live listener health (Permission + Service Bound + Reconnect + Scan status bar), installed-first Linked Apps with Bank → Wallex Account mapping, custom package support, OEM background tips, Test Parser simulator, and recent diagnostics log.
- **Settings → Balance checks:** Filterable Pending / Auto-saved / History queue with inline editing (Expense / Income / Transfer, Amount, Fee, Account, To Account, Category, Note) and 1-tap phrase blocking.
- **Settings → Categories / Keywords:** Edit Transfer, ATM, all 15 built-in categories, and custom categories with reset-to-defaults.
- **Settings → Blocked keywords:** Manage user-blocked words alongside built-in OTP/promo/failed-transaction guards.
