# Transaction capture (bank notification auto-entry)

## What it does
- Reads **linked bank/wallet app notifications** on Android (Notification Listener).
- Matches keywords → our existing categories (Food, Transport, Bills, …).
- **Always-blocked** list ignores OTP / marketing / failed txs; users can add more blocks.
- Mode: **Always review** (Balance checks) or **Auto-save** when confidence is high.
- Matches account by bank/wallet name already in the app.

## Where in the app
More → Transaction capture · Balance checks · Capture keywords · Blocked keywords  
More → Language · Help centre · Privacy policy · Erase data

## Build requirement
Native listener lives in `modules/bank-capture`. It works only in an **Android development / production build** after `npx expo prebuild` (not Expo Go, not web).

iOS: keyword UI and review queue ship; OS does not allow reading other apps’ notifications the same way.

## Reminders when app is closed
Daily / due reminders use a **HIGH** importance channel, exact-alarm permissions, and are **re-hydrated on Home load**. Also allow battery / autostart from Transaction capture so OEMs do not kill background work.
