import AsyncStorage from '@react-native-async-storage/async-storage';
import { addDays, format, setDate, startOfDay, subDays } from 'date-fns';
import { Linking, Platform } from 'react-native';

// Leaf imports avoid expo-notifications DevicePushTokenAutoRegistration side effects.
import { cancelAllScheduledNotificationsAsync } from 'expo-notifications/build/cancelAllScheduledNotificationsAsync';
import { cancelScheduledNotificationAsync } from 'expo-notifications/build/cancelScheduledNotificationAsync';
import {
  AndroidImportance,
  AndroidNotificationVisibility,
} from 'expo-notifications/build/NotificationChannelManager.types';
import {
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-notifications/build/NotificationPermissions';
import {
  addNotificationResponseReceivedListener,
  clearLastNotificationResponse,
  getLastNotificationResponse,
} from 'expo-notifications/build/NotificationsEmitter';
import { setNotificationHandler } from 'expo-notifications/build/NotificationsHandler';
import { SchedulableTriggerInputTypes } from 'expo-notifications/build/Notifications.types';
import { scheduleNotificationAsync } from 'expo-notifications/build/scheduleNotificationAsync';
import { setNotificationChannelAsync } from 'expo-notifications/build/setNotificationChannelAsync';

import { listRecurring, monthKey } from '@/lib/budgets';
import { clampDayOfMonth } from '@/lib/calendar';
import { isGuest, isGuestUserId } from '@/lib/guest';
import { listLoans, loanDueSummary, loanTotalDue } from '@/lib/loans';
import { addInboxNotification, startNotificationInboxListener } from '@/lib/notificationInbox';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

// Enable sound + banner + list so Android does NOT mark foreground notifications silent.
try {
  setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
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
const UNLINKED_BANK_THROTTLE_PREFIX = 'wallex_unlinked_bank_notif_v1:';
const UNLINKED_BANK_COOLDOWN_MS = 12 * 60 * 60 * 1000;

/** Fresh v2 channel IDs so Android never reuses older cached muted channel settings. */
const ANDROID_REMINDERS_CHANNEL_ID = 'wallex-reminders-v2';
const ANDROID_ALERTS_CHANNEL_ID = 'wallex-alerts-v2';
const LEGACY_DAILY_ID = 'daily-expense-reminder';
const ANDROID_NOTIF_COLOR = '#FF5B3D';

function dailyIdFor(userId: string) {
  return `${DAILY_PREFIX}${userId}`;
}

function androidContent(channelId = ANDROID_REMINDERS_CHANNEL_ID) {
  if (Platform.OS !== 'android') return {};
  return { color: ANDROID_NOTIF_COLOR, channelId };
}

async function ensureAndroidChannels() {
  if (Platform.OS !== 'android') return;
  try {
    await setNotificationChannelAsync(ANDROID_REMINDERS_CHANNEL_ID, {
      name: 'Reminders & Due Dates',
      description: 'Daily spending check-ins, loan due dates, and subscription reminders',
      importance: AndroidImportance.HIGH,
      sound: 'default',
      enableVibrate: true,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: ANDROID_NOTIF_COLOR,
      bypassDnd: false,
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
      showBadge: false,
    });
    await setNotificationChannelAsync(ANDROID_ALERTS_CHANNEL_ID, {
      name: 'Bank & Account Alerts',
      description: 'Actionable alerts when a transaction arrives from an unlinked bank app',
      importance: AndroidImportance.MAX,
      sound: 'default',
      enableVibrate: true,
      vibrationPattern: [0, 250, 180, 250],
      lightColor: ANDROID_NOTIF_COLOR,
      bypassDnd: false,
      lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
      showBadge: false,
    });
  } catch {
    // Channel APIs unavailable in some environments.
  }
}

/** Opens the system app settings page so the user can enable notifications. */
export async function openAppNotificationSettings() {
  if (Platform.OS === 'web') return;
  try {
    await Linking.openSettings();
  } catch {
    showMessage('Open Settings', 'Enable notifications for Wallex in your phone settings.');
  }
}

/**
 * Check or request OS notification permission.
 * Set `prompt: false` during silent background hydration so startup never spams a system dialog.
 */
export async function ensureNotificationPermissions(opts?: {
  offerSettings?: boolean;
  prompt?: boolean;
}): Promise<boolean> {
  if (Platform.OS === 'web') {
    if (opts?.prompt !== false) {
      showMessage('Not available on web', 'Install the mobile app to get reminders on your phone.');
    }
    return false;
  }

  try {
    await ensureAndroidChannels();

    const current = await getPermissionsAsync();
    if (current.granted && current.status === 'granted') return true;

    if (opts?.prompt === false) {
      return false;
    }

    if (current.canAskAgain !== false) {
      const asked = await requestPermissionsAsync();
      if (asked.granted && asked.status === 'granted') return true;
    }

    if (opts?.offerSettings === false) return false;

    const go = await confirmAction(
      'Allow notifications',
      'Notifications are turned off for Wallex. Open Settings and turn on notifications so reminders and bank alerts can appear.',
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
  opts?: { offerSettings?: boolean; prompt?: boolean; userId?: string }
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
      prompt: opts?.prompt !== false,
    });
    if (!ok) return false;

    await scheduleNotificationAsync({
      identifier: dailyIdFor(userId),
      content: {
        title: 'Log today’s spending',
        body: 'A quick check-in keeps your Wallex accounts accurate.',
        sound: 'default',
        data: { userId, action: 'daily' },
        ...androidContent(ANDROID_REMINDERS_CHANNEL_ID),
      },
      trigger: {
        type: SchedulableTriggerInputTypes.DAILY,
        hour: 20,
        minute: 0,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_REMINDERS_CHANNEL_ID } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Re-arm daily + due-date reminders after cold start / reboot.
 * Never prompts the OS permission dialog silently; only schedules if permission is already granted.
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
    await ensureAndroidChannels();
    if (opts?.dailyEnabled) {
      await scheduleDailyExpenseReminder(true, {
        offerSettings: false,
        prompt: false,
        userId,
      });
    } else {
      await scheduleDailyExpenseReminder(false, {
        offerSettings: false,
        prompt: false,
        userId,
      });
    }
    await refreshMoneyReminders(userId);
  } catch {
    // Never block app start.
  }
}

function loanOverdueStorageKey(userId: string, loanId: string, dayKey: string) {
  return `loan_overdue:${userId}:${loanId}:${dayKey}`;
}

function nextBillingDate(dayOfMonth: number, from = new Date()): Date {
  const year = from.getFullYear();
  const month = from.getMonth() + 1;
  const dueDay = clampDayOfMonth(year, month, dayOfMonth);
  let candidate = startOfDay(setDate(new Date(year, month - 1, 1), dueDay));
  if (candidate < startOfDay(from)) {
    const nextMonthDate = addDays(new Date(year, month, 0), 1);
    const ny = nextMonthDate.getFullYear();
    const nm = nextMonthDate.getMonth() + 1;
    const nextDue = clampDayOfMonth(ny, nm, dayOfMonth);
    candidate = startOfDay(setDate(new Date(ny, nm - 1, 1), nextDue));
  }
  return candidate;
}

/**
 * Schedule local reminders for upcoming subscription billing days and loan due dates.
 * Preserves the active user's daily reminder while cancelling stale due reminders and other users' schedules.
 */
export async function refreshMoneyReminders(userId: string) {
  if (Platform.OS === 'web') return;
  if (!userId || isGuestUserId(userId) || isGuest()) return;
  try {
    const ok = await ensureNotificationPermissions({ offerSettings: false, prompt: false });
    if (!ok) return;

    const { getAllScheduledNotificationsAsync } = await import(
      'expo-notifications/build/getAllScheduledNotificationsAsync'
    );
    const existing = await getAllScheduledNotificationsAsync();
    const ownDailyId = dailyIdFor(userId);
    const cancelIds = existing
      .map((n) => n.identifier)
      .filter(
        (id) =>
          id.startsWith(SUB_PREFIX) ||
          id.startsWith(LOAN_PREFIX) ||
          id === LEGACY_DAILY_ID ||
          (id.startsWith(DAILY_PREFIX) && id !== ownDailyId)
      );
    await Promise.all(
      cancelIds.map((id) => cancelScheduledNotificationAsync(id).catch(() => undefined))
    );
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
          sound: 'default',
          data: { userId, action: 'subscription', ruleId: rule.id },
          ...androidContent(ANDROID_REMINDERS_CHANNEL_ID),
        },
        trigger: {
          type: SchedulableTriggerInputTypes.DATE,
          date: fire,
          ...(Platform.OS === 'android' ? { channelId: ANDROID_REMINDERS_CHANNEL_ID } : {}),
        },
      }).catch(() => undefined);
      scheduledIds.add(subId);
    }

    const openLoans = loans.filter((l) => l.status !== 'paid' && l.due_date);
    const now = new Date();
    for (const loan of openLoans) {
      if (!loan.due_date) continue;
      const due = startOfDay(new Date(loan.due_date + 'T12:00:00'));
      if (Number.isNaN(due.getTime())) continue;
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
              sound: 'default',
              data: { userId, action: 'loan', loanId: loan.id },
              ...androidContent(ANDROID_REMINDERS_CHANNEL_ID),
            },
            trigger: {
              type: SchedulableTriggerInputTypes.DATE,
              date: eveningBefore,
              ...(Platform.OS === 'android' ? { channelId: ANDROID_REMINDERS_CHANNEL_ID } : {}),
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
              sound: 'default',
              data: { userId, action: 'loan', loanId: loan.id },
              ...androidContent(ANDROID_REMINDERS_CHANNEL_ID),
            },
            trigger: {
              type: SchedulableTriggerInputTypes.DATE,
              date: morning,
              ...(Platform.OS === 'android' ? { channelId: ANDROID_REMINDERS_CHANNEL_ID } : {}),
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
        const overdueTitle = due < today ? 'Loan overdue' : 'Loan due today';
        const overdueBody = loanDueSummary(loan);
        await scheduleNotificationAsync({
          identifier: overdueId,
          content: {
            title: overdueTitle,
            body: overdueBody,
            sound: 'default',
            data: { userId, action: 'loan', loanId: loan.id },
            ...androidContent(ANDROID_REMINDERS_CHANNEL_ID),
          },
          trigger: null,
        }).catch(() => undefined);
        await addInboxNotification({
          id: overdueId,
          title: overdueTitle,
          body: overdueBody,
          kind: 'loan',
          actionData: { userId, action: 'loan', loanId: loan.id },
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

/**
 * Notify the user when a real bank transaction arrives from a banking app
 * they haven't added in Wallex yet. Tapping the notification opens Account Creation
 * with that bank pre-selected. Throttled to once every 12h per bank.
 */
export async function notifyUnlinkedBankAccount(params: {
  userId: string;
  bankId: string | null;
  bankLabel: string;
  amount: number;
  currency?: string | null;
  captureItemId: string;
}): Promise<void> {
  if (!params.userId || isGuestUserId(params.userId) || isGuest()) return;
  const bankKey = (params.bankId || params.bankLabel).trim().toLowerCase().replace(/\s+/g, '_');
  const throttleKey = `${UNLINKED_BANK_THROTTLE_PREFIX}${params.userId}:${bankKey}`;

  try {
    const prevRaw = await AsyncStorage.getItem(throttleKey);
    const prevAt = prevRaw ? Number(prevRaw) : 0;
    if (Number.isFinite(prevAt) && Date.now() - prevAt < UNLINKED_BANK_COOLDOWN_MS) {
      return;
    }

    const amtLabel = `${params.currency || 'PKR'} ${params.amount.toLocaleString(undefined, {
      maximumFractionDigits: 2,
    })}`;
    const title = `Add ${params.bankLabel} to Wallex`;
    const body = `We spotted a ${amtLabel} transaction from ${params.bankLabel}. Tap here to create this account in Wallex.`;
    const data: Record<string, string> = {
      userId: params.userId,
      action: 'create_account',
      preset: params.bankLabel,
      bankId: params.bankId ?? '',
      captureItemId: params.captureItemId,
    };
    const notifId = `unlinked-bank:${params.userId}:${bankKey}:${Math.floor(Date.now() / 60000)}`;

    await AsyncStorage.setItem(throttleKey, String(Date.now())).catch(() => undefined);

    await addInboxNotification({
      id: notifId,
      title,
      body,
      kind: 'bank',
      actionData: data,
      userId: params.userId,
    }).catch(() => undefined);

    if (Platform.OS === 'web') return;
    const ok = await ensureNotificationPermissions({ offerSettings: false, prompt: false });
    if (!ok) return;

    await scheduleNotificationAsync({
      identifier: notifId,
      content: {
        title,
        body,
        sound: 'default',
        data,
        ...androidContent(ANDROID_ALERTS_CHANNEL_ID),
      },
      trigger: null,
    });
  } catch {
    // Non-fatal: alert is still queued in Balance checks with an "Add <Bank>" banner.
  }
}

/** Resolve an expo-router path from a tapped notification's data payload. */
export function resolveNotificationRoute(
  data: unknown,
  activeUserId: string | null | undefined
): string | null {
  if (!data || typeof data !== 'object') return null;
  const rec = data as Record<string, unknown>;
  const uid = typeof rec.userId === 'string' ? rec.userId : null;
  if (uid && activeUserId && uid !== activeUserId) return null;

  const action = typeof rec.action === 'string' ? rec.action : '';
  if (action === 'create_account') {
    const preset = typeof rec.preset === 'string' ? rec.preset.trim() : '';
    const fromCapture = typeof rec.captureItemId === 'string' ? rec.captureItemId.trim() : '';
    const qs: string[] = [];
    if (preset) qs.push(`preset=${encodeURIComponent(preset)}`);
    if (fromCapture) qs.push(`fromCapture=${encodeURIComponent(fromCapture)}`);
    return qs.length > 0 ? `/account-form?${qs.join('&')}` : '/account-form';
  }
  if (action === 'loan') return '/(tabs)/loans';
  if (action === 'subscription') return '/subscriptions';
  if (action === 'balance_checks') return '/balance-checks';
  return null;
}

/** Subscribe to notification taps (including cold-start launch taps) and return a cleanup function. */
export function subscribeNotificationNavigation(
  activeUserId: string | null | undefined,
  onNavigate: (href: string) => void
): () => void {
  if (Platform.OS === 'web' || !activeUserId || isGuestUserId(activeUserId) || isGuest()) {
    return () => undefined;
  }

  let handledId: string | null = null;
  const dispatchData = (id: string | undefined, data: unknown) => {
    if (id && handledId === id) return;
    const href = resolveNotificationRoute(data, activeUserId);
    if (!href) return;
    if (id) handledId = id;
    onNavigate(href);
  };

  try {
    const last = getLastNotificationResponse();
    if (last?.notification?.request?.content?.data) {
      dispatchData(
        last.notification.request.identifier,
        last.notification.request.content.data
      );
      clearLastNotificationResponse();
    }
  } catch {
    // Ignore if unavailable on host.
  }

  try {
    const sub = addNotificationResponseReceivedListener((response) => {
      dispatchData(
        response.notification.request.identifier,
        response.notification.request.content.data
      );
    });
    return () => {
      try {
        sub.remove();
      } catch {
        // ignore
      }
    };
  } catch {
    return () => undefined;
  }
}

/** Cancel all scheduled local notifications (used on sign-out / guest switch). */
export async function cancelAllLocalNotifications() {
  if (Platform.OS === 'web') return;
  try {
    await cancelAllScheduledNotificationsAsync();
  } catch {
    // ignore
  }
}
