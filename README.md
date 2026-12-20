# Wallex

Personal finance & live transaction tracking app built with **Expo (SDK 57)**, **React Native**, **Expo Router**, **Supabase**, and a custom native Android **NotificationListenerService** module.

Track expenses, income, wallets, bank accounts, loans, and analytics — with live on-device capture for Bank App, SMS, and Gmail transaction alerts.

## Features

- **Live Android Transaction Capture (Bank Apps, SMS & Gmail)**
  - Captures real-time bank & digital wallet alerts via a custom Kotlin `NotificationListenerService` (`modules/bank-capture/`)
  - Optional opt-in **SMS** and **Gmail** bank alert detection — strictly through Notification Access (**no `READ_SMS` or `QUERY_ALL_PACKAGES` permissions**) with native on-device filtering that ignores personal chats, OTPs, and promotional spam
  - **4-layer cross-channel deduplication** across Bank App + SMS + Gmail (TID/reference matching, ±10 min cross-channel amount/direction matching, recent-ledger guard, and self-transfer pairing)
  - Accurate sender, receiver, merchant, and counterparty bank extraction
  - **Balance Checks** review queue with one-tap **Confirm**, **Confirm all**, inline editing, blocked keywords, and missing-bank account creation prompts
- **Wallets & Accounts**: Banks, digital wallets, cash, savings accounts, custom icons, archived accounts, and internal transfers
- **Expenses & Income**: Custom categories, bank fees / WHT, counterparty details, receipt photos, and instant search
- **Loans**: Lent & borrowed tracking with partial/full repayments, interest support, write-off/undo, and full inclusion in Statistics
- **Statistics & Statements**: Day / Week / Month / Custom Range breakdowns by account and type, plus full **PDF** and **CSV** statement exports
- **Offline-First Storage Modes**: Choose **Cloud + Device sync**, **Device-only**, or **Guest mode**, with resilient session persistence across offline restarts
- **Security & Privacy**: Email OTP + Google sign-in (Supabase Auth + Postgres RLS), App Lock (PIN & Biometrics), secure account deletion, and local-only notification parsing
- **Clean Adaptive UI**: Light & Dark themes with an animated **Sun ↔ Moon** toggle, display currency picker, multi-language support, and interactive onboarding & **How it works** walkthrough

## Download Android APK

Installable Android release builds (`arm64-v8a`, under 40 MB — no Expo Go required):

**[GitHub Releases → Download Latest APK](https://github.com/muhammadahmadbajwa811-collab/Wallex/releases/latest)**

> On Android, allow installation from your browser or file manager if prompted (*Install unknown apps*).
> To enable live transaction capture, open **Settings → Transaction capture** and grant **Notification access** for Wallex.

## Tech Stack

| Layer | Technology |
| --- | --- |
| App | Expo SDK 57, React Native 0.86, TypeScript, Expo Router |
| Native Android Capture | Custom Expo Module (`modules/bank-capture/`, Kotlin `NotificationListenerService`) |
| Backend | Supabase (Auth, Postgres with RLS, Storage) |
| Charts & Motion | `react-native-gifted-charts`, `react-native-reanimated`, `react-native-svg` |
| Builds | Local Gradle Release APK (`arm64-v8a`) & EAS Build |

## Developer Setup

### 1. Clone & install

```bash
git clone https://github.com/muhammadahmadbajwa811-collab/Wallex.git
cd Wallex
npm install
```

### 2. Configure Supabase

1. Create a project at [supabase.com](https://supabase.com).
2. In **SQL Editor**, run the schema migrations in order:
   - `supabase/schema.sql`
   - `supabase/schema_v2.sql` → `supabase/schema_v2_fix.sql`
   - `supabase/schema_v3.sql` through `supabase/schema_v26_launch_fixes.sql` (in numeric order `v3` → `v26`, including `schema_v25_delete_account.sql` and `schema_v26_launch_fixes.sql` for full account deletion and launch fixes)
3. Go to **Project Settings → API** and copy your Project URL and `anon` public key.
4. Go to **Authentication → Attack Protection** and enable **Leaked password protection**.
5. *(Optional)* Apply the branded OTP templates in `supabase/email_templates/` under **Authentication → Email Templates**.
6. *(Optional)* For **Google sign-in**, enable Google in Supabase Auth Providers, create a Google Cloud **Web** OAuth client, and add redirect URLs `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback` and `wallex://auth/callback`.

### 3. Environment variables

```bash
cp .env.example .env
```

Fill in `.env`:

```env
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_ANON_KEY
```

Never place the Supabase `service_role` key in the client app.

### 4. Run & test

```bash
# Start Metro dev server
npm start

# TypeScript check
npm run typecheck

# Run the 50-case notification capture & deduplication test suite
npm run test:capture
```

> **Note on Expo Go:** You can preview standard screens on web (`w`) or in **Expo Go (SDK 57)** (`npx expo start --tunnel`), but live Android notification capture (`modules/bank-capture/`) requires a native Android dev or release build.

## Build an Android Release APK

### Option A — Local Gradle Release Build (Java 17 + Android SDK 36)

```bash
npx expo prebuild --platform android --no-install
cd android
./gradlew assembleRelease
```

The signed APK is output to `android/app/build/outputs/apk/release/app-release.apk`.

### Option B — EAS Build

```bash
npx eas-cli login
npx eas-cli build -p android --profile preview
```

Download the built APK from the Expo dashboard and optionally attach it to a [GitHub Release](https://github.com/muhammadahmadbajwa811-collab/Wallex/releases).

## Project Structure

```text
app/                   # Expo Router screens (tabs, auth, forms, settings, capture)
assets/                # App icons, splash assets, and visual resources
components/            # Reusable UI, charts, theme toggle, lock gate, splash
constants/             # Colors, categories, bank & SMS/Gmail package registries
lib/                   # Auth, Supabase client, ledger, sync, export, capture engine
modules/bank-capture/  # Native Android Kotlin NotificationListenerService Expo module
scripts/               # Automated capture & parser test suite
supabase/              # Postgres SQL migrations (v1–v26) and email templates
types/                 # Shared TypeScript definitions
```

## License

Apache-2.0 — see [LICENSE](LICENSE).
