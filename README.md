# Expense Tracker

Cross-platform personal finance app built with **Expo (SDK 57)**, **Expo Router**, and **Supabase**.

Track expenses and income, manage wallets/accounts, loans, budgets, goals, subscriptions, and stats — with a coral Budge-inspired UI.

## Features

- Email + Google auth (Supabase) with secure session storage
- Expenses, income, transfers, receipts, and search
- Accounts / wallets (banks, cash, custom) with balances
- Loans (lent / borrowed), budgets, recurring rules & subscriptions
- Goals & savings, reminders / financial tasks
- Statistics: Daily / Weekly / Monthly + Income / Expenses
- Light / dark / system theme, display currency picker
- Profile photo, app lock (PIN / biometrics), export backup
- Offline drafts when the network drops while saving a transaction
- Onboarding welcome flow for new users

## Download Android APK

Installable builds (home-screen app icon, no Expo Go):

**[Releases → Download APK](https://github.com/muhammadahmadbajwa811-collab/Expense-Tracker/releases/latest)**

> On Android, allow install from your browser/file manager if prompted (“Install unknown apps”).

## Tech stack

| Layer | Choice |
|--------|--------|
| App | Expo SDK 57, React Native, TypeScript, Expo Router |
| Backend | Supabase (Auth + Postgres + RLS) |
| Charts | `react-native-gifted-charts` |
| Builds | EAS Build (Android APK) |

## Setup (developers)

### 1. Clone & install

```bash
git clone https://github.com/muhammadahmadbajwa811-collab/Expense-Tracker.git
cd Expense-Tracker
npm install
```

### 2. Supabase

1. Create a free project at [supabase.com](https://supabase.com)
2. In **SQL Editor**, run in order:
   - `supabase/schema.sql`
   - `supabase/schema_v2.sql`
   - `supabase/schema_v2_fix.sql`
   - `supabase/schema_v3.sql`
   - `supabase/schema_v4.sql`
   - `supabase/schema_v5_theme_light.sql`
   - `supabase/schema_v6_profile.sql` (avatars + delete account)
   - `supabase/schema_v7_day_of_month.sql`
   - `supabase/schema_v8_counterparty.sql` (receiver/sender name + bank on transactions)
   - `supabase/schema_v9_security.sql` (function search_path + delete-account grants)
   - `supabase/schema_v10_security.sql` (clears SECURITY DEFINER advisor warnings)
3. **Project Settings → API** → copy Project URL and anon key
4. **Authentication → Attack Protection** → enable **Leaked password protection**
4. Auth → Email: enable Email (for easy testing, turn off “Confirm email”)
5. **Google sign-in (optional):** see `.env.example` — enable Google in Supabase Auth Providers, create a Google Cloud **Web** OAuth client, and add redirect URLs including `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback` and `expensetracker://auth/callback`

### 3. Environment

```bash
cp .env.example .env
```

Fill in:

```env
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_ANON_KEY
```

Never put the `service_role` key in the app.

### 4. Run

```bash
npm start
```

Then:

- Press `w` for web, or  
- Scan the QR / open the URL in **Expo Go (SDK 57)** on your phone

More detail: see `SETUP.txt`.

## Open on your phone with Expo Go (live updates)

Use this while developing so code changes reload on your device.

1. Install **Expo Go SDK 57** from [https://expo.dev/go](https://expo.dev/go) (Play Store is often outdated).
2. On your PC, in the project folder:

   ```bash
   npx expo start --tunnel
   ```

3. Phone and PC: preferably same Wi‑Fi (tunnel still helps if LAN fails).
4. Open **Expo Go** → scan the QR code, or enter the `exp://…` URL from the terminal.
5. Log in with your app account and test. Save files on the PC to reload on the phone.

## Build a new Android APK

Requires a free [Expo](https://expo.dev) account:

```bash
npx eas-cli login
npx eas-cli build -p android --profile preview
```

When the build finishes, download the APK from the Expo link, install it on your phone, and optionally attach it to a [GitHub Release](https://github.com/muhammadahmadbajwa811-collab/Expense-Tracker/releases).

## Project structure (high level)

```
app/                 # Screens (Expo Router)
components/          # UI, calendar, time picker, motion
constants/           # Colors, categories, banks
lib/                 # Auth, expenses, accounts, goals, etc.
supabase/            # SQL schemas
types/               # Shared TypeScript types
```

## License

Apache-2.0 — see `LICENSE`.
