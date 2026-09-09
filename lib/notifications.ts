import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, format, setDate, startOfDay, subDays } from 'date-fns';
import { Linking, Platform } from 'react-native';

// Import leaf modules only. The `expo-notifications` barrel loads
// DevicePushTokenAutoRegistration.fx, which calls addPushTokenListener and
// throws in Expo Go on Android (remote push removed in SDK 53+). Local
// notifications still work when those side effects are avoided.
import { cancelAllScheduledNotificationsAsync } from 'expo-notifications/build/cancelAllScheduledNotificationsAsync';
import { cancelScheduledNotificationAsync } from 'expo-notifications/build/cancelScheduledNotificationAsync';
import { AndroidImportance } from 'expo-notifications/build/NotificationChannelManager.types';
import {
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-notifications/build/NotificationPermissions';
import { setNotificationHandler } from 'expo-notifications/build/NotificationsHandler';
import { SchedulableTriggerInputTypes } from 'expo-notifications/build/Notifications.types';
import { scheduleNotificationAsync } from 'expo-notifications/build/scheduleNotificationAsync';
import { setNotificationChannelAsync } from 'expo-notifications/build/setNotificationChannelAsync';

import { isGuest, isGuestUserId } from '@/lib/guest';
import { listRecurring, monthKey } from '@/lib/budgets';
import { clampDayOfMonth } from '@/lib/calendar';
import { listLoans, loanDueSummary, loanTotalDue } from '@/lib/loans';
import { addInboxNotification, startNotificationInboxListener } from '@/lib/notificationInbox';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

try {
  setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch {
  // Native handler unavailable in some environments.
}

try {
  startNotificationInboxListener();
} catch {
  // Listener optional on web / unsupported hosts.
}

const DAILY_PREFIX = 'daily-expense-reminder:';
const SUB_PREFIX = 'sub-due:';
const LOAN_PREFIX = 'loan-due:';
const ANDROID_CHANNEL_ID = 'expense-tracker-reminders';
/** Legacy unscoped daily id — cancel on hydrate so it cannot fire in guest mode. */
const LEGACY_DAILY_ID = 'daily-expense-reminder';

function dailyIdFor(userId: string) {
  return `${DAILY_PREFIX}${userId}`;
}

function notifData(userId: string) {
  return { userId };
}
const ANDROID_NOTIF_COLOR = '#FF5B3D';

function androidNotificationContent() {
  if (Platform.OS !== 'android') return {};
  return { color: ANDROID_NOTIF_COLOR };
}

function currentMonthKey() {
  return format(new Date(), 'yyyy-MM');
}

async function ensureAndroidChannel() {
  if (Platform.OS !== 'android') return;
  try {
    // HIGH so reminders still surface when the app is closed / phone is idle.
    await setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: 'Reminders',
      importance: AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: ANDROID_NOTIF_COLOR,
      bypassDnd: false,
      lockscreenVisibility: 1,
    });
  } catch {
    // Channel APIs unavailable in some environments.
  }
}

/** Opens the system app settings page (user can enable notifications there). */
export async function openAppNotificationSettings() {
  if (Platform.OS === 'web') return;
  try {
    await Linking.openSettings();
  } catch {
    showMessage('Open Settings', 'Enable notifications for Expense Tracker in your phone settings.');
  }
}

/**
 * Ask for notification permission. If the OS won't show the prompt again,
 * offer to open system Settings.
 */
export async function ensureNotificationPermissions(opts?: {
  /** When true (default), prompt to open Settings if permission is blocked. */
  offerSettings?: boolean;
}): Promise<boolean> {
  if (Platform.OS === 'web') {
    showMessage('Not available on web', 'Install the mobile app to get reminders on your phone.');
    return false;
  }

  try {
    await ensureAndroidChannel();

    const current = await getPermissionsAsync();
    if (current.granted) return true;

    // First-time / can ask again → system permission dialog
    if (current.canAskAgain !== false) {
      const asked = await requestPermissionsAsync();
      if (asked.granted) return true;
    }

    if (opts?.offerSettings === false) return false;

    const go = await confirmAction(
      'Allow notifications',
      'Notifications are off for this app. Open Settings and turn on notifications so daily reminders and budget alerts can appear.',
      { confirmLabel: 'Open Settings', cancelLabel: 'Not now' }
    );
    if (go) {
      await openAppNotificationSettings();
    }
    return false;
  } catch {
    return false;
  }
}

export async function scheduleDailyExpenseReminder(
  enabled: boolean,
  opts?: { offerSettings?: boolean; userId?: string }
) {
  if (Platform.OS === 'web') return false;
  if (isGuest()) return false;
  const userId = opts?.userId;
  try {
    await cancelScheduledNotificationAsync(LEGACY_DAILY_ID).catch(() => undefined);
    if (userId) {
      await cancelScheduledNotificationAsync(dailyIdFor(userId)).catch(() => undefined);
    }
    if (!enabled) return true;
    if (!userId || isGuestUserId(userId)) return false;
    const ok = await ensureNotificationPermissions({
      offerSettings: opts?.offerSettings !== false,
    });
    if (!ok) return false;

    await scheduleNotificationAsync({
      identifier: dailyIdFor(userId),
      content: {
        title: 'Log today’s spending',
        body: 'A quick check-in keeps your wallet accurate.',
        sound: true,
        data: notifData(userId),
        ...androidNotificationContent(),
      },
      trigger: {
        type: SchedulableTriggerInputTypes.DAILY,
        hour: 20,
        minute: 0,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Re-arm daily + due-date reminders after cold start / reboot.
 * Schedules can be dropped by OEM battery savers; calling this when Home loads
 * keeps them alive without waiting for the user to toggle Settings again.
 */
export async function hydrateNotificationSchedules(
  userId: string,
  opts?: { dailyEnabled?: boolean }
) {
  if (Platform.OS === 'web') return;
  if (!userId || isGuestUserId(userId) || isGuest()) {
    await cancelAllLocalNotifications().catch(() => undefined);
    return;
  }
  try {
    if (opts?.dailyEnabled) {
      await scheduleDailyExpenseReminder(true, { offerSettings: false, userId });
    } else {
      await scheduleDailyExpenseReminder(false, { offerSettings: false, userId });
    }
    await refreshMoneyReminders(userId);
  } catch {
    // Never block app start.
  }
}

function budgetAlertStorageKey(userId: string, tier: '80' | '100', periodKey: string) {
  return `budget_alert:${userId}:${periodKey}:${tier}`;
}

function loanOverdueStorageKey(userId: string, loanId: string, dayKey: string) {
  return `loan_overdue:${userId}:${loanId}:${dayKey}`;
}

export async function notifyBudgetWarning(
  spent: number,
  budget: number,
  opts?: { userId?: string; period?: 'daily' | 'weekly' | 'monthly'; periodKey?: string }
) {
  if (Platform.OS === 'web') return;
  if (isGuest()) return;
  const userId = opts?.userId;
  if (!userId || isGuestUserId(userId)) return;
  if (budget <= 0) return;
  const ratio = spent / budget;
  if (ratio < 0.8) return;

  const period = opts?.period ?? 'monthly';
  const periodKey = opts?.periodKey ?? currentMonthKey();
  const label =
    period === 'daily' ? 'today’s budget' : period === 'weekly' ? 'this week’s budget' : 'this month’s budget';
  const tier: '80' | '100' = ratio >= 1 ? '100' : '80';
  const key = budgetAlertStorageKey(userId, tier, `${period}:${periodKey}`);
  const already = await AsyncStorage.getItem(key);
  if (already) return;

  const title = tier === '100' ? 'Budget reached' : 'Budget warning';
  const body =
    tier === '100'
      ? `You’ve hit ${label}. Review spending before adding more.`
      : `You’ve used over 80% of ${label}.`;

  try {
    const ok = await ensureNotificationPermissions({ offerSettings: false });
    if (!ok) return;
    const notifId = `budget:${userId}:${period}:${periodKey}:${tier}`;
    await scheduleNotificationAsync({
      identifier: notifId,
      content: {
        title,
        body,
        data: notifData(userId),
        ...androidNotificationContent(),
      },
      trigger: Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : null,
    });
    await addInboxNotification({
      title,
      body,
      kind: 'budget',
      id: notifId,
      userId,
    });
    await AsyncStorage.setItem(key, '1');
  } catch {
    // Local notifications may be unavailable; keep UI usable.
  }
}

function nextBillingDate(dayOfMonth: number, from = new Date()): Date {
  const year = from.getFullYear();
  const month = from.getMonth() + 1;
  const dueDay = clampDayOfMonth(year, month, dayOfMonth);
  let candidate = startOfDay(setDate(new Date(year, month - 1, 1), dueDay));
  if (candidate < startOfDay(from)) {
    const nextMonthDate = addDays(new Date(year, month, 0), 1); // first of next month
    const ny = nextMonthDate.getFullYear();
    const nm = nextMonthDate.getMonth() + 1;
    const nextDue = clampDayOfMonth(ny, nm, dayOfMonth);
    candidate = startOfDay(setDate(new Date(ny, nm - 1, 1), nextDue));
  }
  return candidate;
}

/**
 * Schedule local reminders for upcoming subscription billing days and loan due dates.
 * Safe to call on Home focus; replaces previous money reminders only.
 */
export async function refreshMoneyReminders(userId: string) {
  if (Platform.OS === 'web') return;
  if (!userId || isGuestUserId(userId) || isGuest()) return;
  try {
    const ok = await ensureNotificationPermissions({ offerSettings: false });
    if (!ok) return;

    // Clear previous due reminders for this device (rebuilt below for this account only).
    const { getAllScheduledNotificationsAsync } = await import(
      'expo-notifications/build/getAllScheduledNotificationsAsync'
    );
    const existing = await getAllScheduledNotificationsAsync();
    const cancelIds = existing
      .map((n) => n.identifier)
      .filter(
        (id) =>
          id.startsWith(SUB_PREFIX) ||
          id.startsWith(LOAN_PREFIX) ||
          id.startsWith(DAILY_PREFIX) ||
          id === LEGACY_DAILY_ID
      );
    // Cancel all money dues + every account's daily — only the active user is re-armed below.
    await Promise.all(cancelIds.map((id) => cancelScheduledNotificationAsync(id).catch(() => undefined)));
    const cancelSet = new Set(cancelIds);
    const scheduledIds = new Set(
      existing.map((n) => n.identifier).filter((id) => !cancelSet.has(id))
    );

    const [rules, loans] = await Promise.all([
      listRecurring().catch(() => []),
      listLoans().catch(() => []),
    ]);

    const today = startOfDay(new Date());
    const horizon = addDays(today, 3);

    const thisMonth = monthKey(today);
    const activeSubs = rules.filter(
      (r) => r.active && r.is_subscription && r.last_generated_month !== thisMonth
    );
    for (const rule of activeSubs) {
      const due = nextBillingDate(rule.day_of_month, today);
      if (due > horizon) continue;
      // Remind at 9:00 on due day (or tomorrow morning if due is today and late).
      const fire = new Date(due);
      fire.setHours(9, 0, 0, 0);
      if (fire <= new Date()) continue;

      const subId = `${SUB_PREFIX}${rule.id}:${format(due, 'yyyy-MM-dd')}`;
      if (scheduledIds.has(subId)) continue;
      await scheduleNotificationAsync({
        identifier: subId,
        content: {
          title: 'Subscription due',
          body: `${rule.title} is expected around today. Bank alerts will mark it paid.`,
          data: notifData(userId),
          ...androidNotificationContent(),
        },
        trigger: {
          type: SchedulableTriggerInputTypes.DATE,
          date: fire,
          ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
        },
      }).catch(() => undefined);
      scheduledIds.add(subId);
    }

    const openLoans = loans.filter((l) => l.status !== 'paid' && l.due_date);
    const now = new Date();
    for (const loan of openLoans) {
      if (!loan.due_date) continue;
      const due = startOfDay(new Date(loan.due_date + 'T12:00:00'));
      const total = loanTotalDue(loan);
      const body =
        loan.direction === 'lent'
          ? `${loan.person_name} owes you ${total}.`
          : `You owe ${loan.person_name} ${total}.`;

      const eveningBefore = new Date(subDays(due, 1));
      eveningBefore.setHours(20, 0, 0, 0);
      if (eveningBefore > now && eveningBefore <= addDays(today, 3)) {
        const eveId = `${LOAN_PREFIX}${loan.id}:${loan.due_date}:eve`;
        if (!scheduledIds.has(eveId)) {
          await scheduleNotificationAsync({
            identifier: eveId,
            content: {
              title: 'Loan due tomorrow',
              body,
              data: notifData(userId),
              ...androidNotificationContent(),
            },
            trigger: {
              type: SchedulableTriggerInputTypes.DATE,
              date: eveningBefore,
              ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
            },
          }).catch(() => undefined);
          scheduledIds.add(eveId);
        }
      }

      const morning = new Date(due);
      morning.setHours(9, 0, 0, 0);
      if (morning > now && due <= addDays(today, 3)) {
        const dayId = `${LOAN_PREFIX}${loan.id}:${loan.due_date}:day`;
        if (!scheduledIds.has(dayId)) {
          await scheduleNotificationAsync({
            identifier: dayId,
            content: {
              title: 'Loan due today',
              body:
                loan.direction === 'lent'
                  ? `${loan.person_name} owes you ${total} — due today.`
                  : `You owe ${loan.person_name} ${total} — due today.`,
              data: notifData(userId),
              ...androidNotificationContent(),
            },
            trigger: {
              type: SchedulableTriggerInputTypes.DATE,
              date: morning,
              ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
            },
          }).catch(() => undefined);
          scheduledIds.add(dayId);
        }
      } else if (due <= today) {
        const todayKey = format(today, 'yyyy-MM-dd');
        const overdueId = `${LOAN_PREFIX}${loan.id}:${todayKey}:overdue`;
        const sentKey = loanOverdueStorageKey(userId, loan.id, todayKey);
        if (scheduledIds.has(overdueId) || (await AsyncStorage.getItem(sentKey))) {
          continue;
        }
        const soon = new Date(now.getTime() + 4000);
        const overdueTitle = due < today ? 'Loan overdue' : 'Loan due today';
        const overdueBody = loanDueSummary(loan);
        await scheduleNotificationAsync({
          identifier: overdueId,
          content: {
            title: overdueTitle,
            body: overdueBody,
            data: notifData(userId),
            ...androidNotificationContent(),
          },
          trigger: {
            type: SchedulableTriggerInputTypes.DATE,
            date: soon,
            ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL_ID } : {}),
          },
        }).catch(() => undefined);
        await addInboxNotification({
          id: overdueId,
          title: overdueTitle,
          body: overdueBody,
          kind: 'loan',
          userId,
        }).catch(() => undefined);
        await AsyncStorage.setItem(sentKey, '1').catch(() => undefined);
        scheduledIds.add(overdueId);
      }
    }
  } catch {
    // Never block the app on reminder failures.
  }
}

/** @deprecated Prefer targeted cancels; kept for rare full reset. */
export async function cancelAllLocalNotifications() {
  if (Platform.OS === 'web') return;
  try {
    await cancelAllScheduledNotificationsAsync();
  } catch {
    // ignore
  }
}
