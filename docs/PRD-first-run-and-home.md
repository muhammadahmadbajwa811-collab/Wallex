# PRD: First-run, empty Home, and the “I don’t want to look at it” problem

**Product:** Expense Tracker (Expo 57, Android-first)  
**Status:** Proposed  
**Date:** 7 Sep 2026  
**Owner:** Product / engineering (this repo)

---

## 1. One-line problem

The app already has a serious finance OS behind it. A first-time user never feels that — they hit an account wall, a feature tour, then a **loud empty dashboard**. Home is the screen you open every day, and right now it is the weakest, most tiring view in the app.

## 2. Why this is not “just make it cooler”

You said you don’t even want to look at Home. That is a real signal. It is **not** mainly because the app lacks effects.

Wallet already looks like a product (ATM cards, bank brands, depth). Home looks like a **template**: a huge coral slab, a giant `+0`, an income/expense card overlapping it, then “No transactions yet.” Cool apps feel calm when empty and rich when full. Home currently feels busy when empty and generic when full.

**Decision:** upgrade Home’s layout and first-run, not a new design system, not new UI libraries, not a restyle of every screen.

Constraints that stay true:

- Android APK hard cap **under 40 MB**
- **No new npm packages**
- **Do not drop features** to hit the cap
- Expo SDK 57 docs only

---

## 3. Goals

A new user can:

1. Be inside the app in **under 15 seconds** (guest or signed-in).
2. Understand what this app is for **without four feature slides**.
3. Log a first expense in **under 60 seconds**, with one obvious button.
4. Open Home the next day and **want** to look at it: quiet header, one money number that means something, a list of their life.

## 4. Non-goals

- Rebrand / rename the app (separate decision).
- Add icon packs, Lottie, extra chart libraries, or illustration kits.
- Remove loans, goals, subscriptions, budgets, or guest mode.
- Multi-currency conversion.
- A different Home for power users vs beginners beyond empty vs filled states.

---

## 5. Users

| Persona | What they need first | What they need later |
|---|---|---|
| **Try-it guest** (Pakistan / similar) | Log spend on this phone, no email | Upgrade to an account before 60 tx / uninstall |
| **New signed-up user** | Confirm they’re in the right app, set cash/bank + opening balance | Cloud sync, budgets, loans |
| **Returning daily user** | Glance: spent today / this month, tap to add | Stats, loans, goals — already exist |

Primary market signal in this codebase: PK banks/wallets, PKR-scale quick amounts, loans as a first-class tab. Keep that. Don’t Westernize it into “just split the bill.”

---

## 6. Current first-run (what fails)

```
Open app
  → Login titled “Welcome back”
      → Continue as guest  → empty Home (no onboarding)
      → Create account → email confirm → “You’re in” + support email
          → 4 feature slides → Cash Wallet Rs 0
              → Home: coral hero, +0, empty list, + opens 4 choices
```

### Failure map

| ID | Hesitation | User feeling | Root cause |
|---|---|---|---|
| H1 | First screen is returning-user login | “This isn’t for me yet” | No pre-auth product story; “Welcome back”; signup is a footer link |
| H2 | Guests skip setup entirely | Empty Home with no coaching | AuthGate marks guest as onboarded |
| H3 | Signed-up users get a tour, not setup | “Pretty, but I still have zeros” | Onboarding slides explain features; Cash Wallet created at 0; no name / balance / budget |
| H4 | Welcome leads with support email | “Is this app unfinished?” | Wrong content priority |
| H5 | Empty Home is the full dashboard with empty data | Tired, nothing to tap | No designed empty state; EmptyState has no action |
| H6 | `+` is a 4-item exam | Decision fatigue | Expense / income / transfer / loan equally weighted |
| H7 | Loans is a primary tab with nothing in it | “Wrong app?” or a lock screen (guest) | IA treats advanced modules as equal to Home |
| H8 | Important tools live in More | Power features invisible | Budgets/goals/subs buried |

H5 + visual noise is why **you** don’t want to open Home. First-run just makes that screen appear before it has earned the dashboard chrome.

---

## 7. Target first-run

### 7.1 Guest (default try path)

```
Open app
  → Entry: “Track money on this phone”
      [ Continue as guest ]  [ I have an account ]  [ Create account ]
  → 60-second setup (3 short steps, skippable except currency confirm)
      1. What should we call you? (optional)
      2. Currency (pre-filled from device, PK → PKR)
      3. Starting cash (optional number; creates Cash Wallet with that balance)
  → Home empty state
      One line: “Log what you just spent”
      One button: Add expense
      Secondary: Add income
  → After first save: Home becomes the real dashboard (quiet version)
```

Guest limits stay (60 tx, 1 cash + 1 bank/wallet). Banner to create an account stays, but it is not the hero of Home.

### 7.2 New account

Same setup steps after email/Google succeed. Drop the “You’re in / email support” screen as a blocker. Support stays in More / Profile.

Replace the 4 feature slides with the 3 setup steps. Feature education happens **in context** (first time you open Wallet / Loans / Stats), not as a gate.

### 7.3 Returning user

Login screen can say “Welcome back.” New users never see that as the only headline.

---

## 8. Home: product + visual spec

### 8.1 Honest UI verdict

| Question | Answer |
|---|---|
| Does the whole app need a visual overhaul? | **No.** Wallet, cards, motion, dark mode are already ahead of Home. |
| Does Home need a visual upgrade? | **Yes.** It is the daily screen and it currently looks like a loud clone of every 2019 coral-fintech template. |
| Will more gradient / more glass / more animation fix “I don’t want to look at it”? | **No.** That would make fatigue worse. |
| What “very cool and beautiful” means here | **Quiet, expensive, glanceable** — like opening a well-designed wallet, not a marketing landing page. |

What is visually wrong on Home today:

1. **Coral occupies half the first viewport.** Same `ScreenHero` language as Login, Welcome, Wallet, Loans, Stats, More. After three screens you are sick of it.
2. **The number is meaningless when empty.** A 40px `+0` on a gradient is the opposite of premium.
3. **Overlapping income/expense card** (`marginTop: -28`) is a dated fintech cliché and fights the hero.
4. **Everything is `fontWeight: '800'`.** No quiet labels, so nothing feels important.
5. **Empty state has no primary action.** The FAB is covered by tab bar + 4-choice menu.
6. **FontAwesome at every size** looks like a bootstrap admin theme next to the ATM cards.
7. **Dashboard modules appear before they have data** (category budgets, insights, pills). Empty Home should be short.

What is already good (keep):

- Coral as **accent**, not as wallpaper
- ATM cards and bank assets (this is the beauty bar)
- Quick amounts 100 / 500 / 1000 / 5000
- Guest honesty copy
- Dark mode tokens

### 8.2 Target Home layout

**Empty (0 transactions)**

```
┌ compact bar: avatar    Hey, Ahmad          bell  search ┐
│                                                         │
│  White/dark money card                                  │
│  This month                                             │
│  —                                                      │
│  [ Add expense ]     Add income                         │
│                                                         │
│  Latest                                                 │
│  Soft empty: “Nothing here yet. Start with lunch,       │
│  petrol, or a transfer in.”                             │
└                                                         ┘
[+ is Add expense]
```

**Has data**

```
┌ compact bar: avatar    Hey, Ahmad          bell  search ┐
│                                                         │
│  Money card (surface, not full-bleed coral)             │
│  Spent this month          Rs 24,800                    │
│  In Rs 80,000   ·   Left Rs 55,200                      │
│  [thin budget bar only if a budget exists]              │
│  Wallet  Rs 12,400  →                                   │
│                                                         │
│  Latest                              See all            │
│  Today                                                  │
│  Food  Lunch with Ali                      − Rs 850     │
│  ... list is 70% of the screen ...                      │
└                                                         ┘
[+ add expense]
[long-press or “More” on sheet: income, transfer, loan]
```

Rules:

- No full-bleed coral hero on Home.
- No overlapping floating card.
- No budget tabs until a budget exists.
- No category pills until ≥ 2 categories have activity.
- Net worth is one tappable row, not a second dashboard.
- Greeting uses display name; if missing, “Hey” + first-run name prompt later, never a raw email local-part if we can avoid it.

### 8.3 `+` button

| Action | How |
|---|---|
| Add expense | Single tap on `+` |
| Income, transfer, loan | Sheet with those three + “More” |
| First-time empty | Also a full-width **Add expense** on the money card (don’t make people discover FAB) |

### 8.4 Tabs (phase after Home)

Keep five tabs (don’t drop Loans — it is a market feature). Change **empty Loans**: friendly “Track money you lent or borrowed” + one button, not a dead dashboard / guest lock as the first impression.

Optional later: hide Loans badge/dot until first loan exists — still keep the tab.

---

## 9. Functional requirements

### Entry & auth

- **R1.** Unauthenticated entry has three equal actions: Guest, Log in, Create account. Headline is product, not “Welcome back.”
- **R2.** “Welcome back” only after we know they have an account (login sub-screen).
- **R3.** Guest still skips email, still shows limits once (entry or a one-line Home footnote), not a paragraph under the fold only.

### Setup (replaces slide tour)

- **R4.** 3-step setup for first guest session and first signed-up session. Skip allowed except we persist a currency (device default is enough).
- **R5.** If they enter a starting cash amount, Cash Wallet is created **with that balance** (balance adjustment / opening entry — reuse existing account + ledger, do not invent a new money model).
- **R6.** If they skip amount, Cash Wallet still exists at 0, but Home CTA is “Add expense” not “here is your net worth.”
- **R7.** Signed-in users: save `onboarding_done`, display name, currency as today. Do **not** show Welcome-support as a required screen.
- **R8.** Existing users who already finished onboarding: no change to their path.

### Home

- **R9.** Empty Home: designed empty, one primary CTA, no fake dashboard modules.
- **R10.** Filled Home: list-first, compact money summary, coral as accent only.
- **R11.** `+` defaults to expense; other types remain one extra tap.
- **R12.** Guest upgrade banner remains below the money card, visually secondary.

### Visual system (Home first, then share)

- **R13.** New Home header component (not `ScreenHero` full-bleed). Other tabs may keep ScreenHero until a follow-up pass.
- **R14.** Typography: display number heavy; labels regular/semibold. Stop using 800 on every string.
- **R15.** No new packages. Reuse FontAwesome; tighten icon containers (one size, one corner radius).
- **R16.** Empty illustration: existing assets only (e.g. cash-wallet image, coral mark). No downloads.

---

## 10. Plan (implementation order)

Do these in order. Each phase is shippable on its own. Do not start a “beautify everything” branch.

### Phase 0 — Copy & routing (0.5–1 day)

Unblocks the feeling of “this app is for me.”

- Rewrite login/entry headline and hierarchy (R1–R3).
- Stop gating on Welcome-support (R7).
- Keep guest → Home working; don’t add a wall.

**Done when:** a stranger understands the app from the first screen; “Welcome back” is not the first thing a new user reads.

### Phase 1 — Setup instead of slides (1–2 days)

- Replace `onboarding.tsx` slides with 3 setup steps (R4–R6).
- Guests get the same setup once (today they skip it).
- Preview-from-Settings can still show a short “how it works” later; it is not the first-run.

**Done when:** first Cash Wallet can open with a real starting amount; currency is confirmed.

### Phase 2 — Empty Home (1 day)

This is the fix for “I don’t want to look at it” **when the app is new**.

- Designed empty (R9, R16).
- Primary **Add expense** on the card (R9, R11).
- Hide budget stack, insights, pills, category budget cards at 0 data.

**Done when:** screenshots of empty Home look intentional, not broken.

### Phase 3 — Home visual redesign with data (2–3 days)

This is the fix for “I don’t want to look at it” **every day**.

- Compact header + surface money card (R10, R13, R14).
- List is the main canvas.
- `+` = expense; sheet for the rest (R11).
- Thin budget bar only if set.

**Done when:** Home with 8–10 real transactions feels like a journal, not a marketing page. Compare side-by-side with Wallet: Home should feel *calmer*, Wallet can stay the flashy cards.

### Phase 4 — Empty Loans + first-time hints (0.5–1 day)

- Loans empty: one sentence + Add loan (H7).
- Optional: first visit to Stats/Wallet coach mark, not a modal stack.

### Phase 5 — More tab IA (optional, 1 day)

- Group “Money tools” with short descriptions.
- Don’t move Goals onto the tab bar (keeps APK/UX simple).
- Profile name still reachable from avatar (already true).

---

## 11. Success criteria

| Metric | Before (approx.) | Target |
|---|---|---|
| Taps to first expense (guest, cold start) | Login → guest → FAB → pick type → form (~6–8) | Entry → guest → (optional skip setup) → Add expense → save (~3–5) |
| Empty Home primary actions | 0 on-canvas | 1 obvious **Add expense** |
| Full-bleed coral on Home | Entire hero | None (accent only) |
| Feature loss | — | Zero (loans, budgets, guest caps unchanged) |
| APK | under 40 MB | still under 40 MB, no new deps |

Qualitative: you should **want** to open Home with a week of data. If you still hate it after Phase 3, the issue is content (what number we show), not decoration — then we iterate the money card copy (spent vs net vs leftover), not add more chrome.

---

## 12. Risks

| Risk | Mitigation |
|---|---|
| Setup feels like another gate | All steps skippable; 3 screens max; guest can skip to empty Home |
| Power users miss income/transfer on `+` | Sheet still lists them; Home empty also has Add income text button |
| Opening-balance accounting bugs | Reuse existing account create + balance adjustment paths; test guest + signed-in |
| Scope creeps into “redesign the app” | Phases 0–3 only touch entry, onboarding, Home, FAB. Other screens wait. |

---

## 13. Open questions (need your call before build)

1. **Money card number:** prefer **spent this month**, **net** (in − out), or **wallet total**? Recommendation: **spent this month** as the hero (matches “expense tracker”); wallet total stays a row.
2. **Loans tab:** keep as tab 3 always, or allow a later “Home / Wallet / Stats / More” if research says so? Recommendation: **keep Loans** for this market; only fix empty state.
3. **Brand name:** stay “Expense Tracker” for this PRD, or rename later? Out of scope here.

---

## 14. Recommendation

Ship **Phases 0–3**. That is the PRD. Do not start with a global UI kit refresh. Home should become the quiet, beautiful daily surface; Wallet can remain the place that looks like plastic cards. First-run should put a real amount and a first expense in front of people, not a tour and a support email.
