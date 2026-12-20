import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format } from 'date-fns';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, Field, Label, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import { CAPTURE_BANKS, type CaptureBank } from '@/constants/bankPackages';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useLanguage } from '@/lib/i18n';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  getCaptureListenerHealth,
  getInstalledBankPackages,
  isCaptureNativeAvailable,
  openAutostartSettings,
  openBatteryOptimizationSettings,
  openNotificationAccessSettings,
  refreshAndScanCapture,
  requestRebindCaptureListener,
  simulateBankNotification,
  type ListenerHealth,
} from '@/lib/transactionCapture';
import { parseBankNotification } from '@/lib/transactionCapture/parser';
import {
  addCustomCapturePackage,
  getCaptureParseBundle,
  getCapturePrefs,
  isListeningToAllBuiltInBanks,
  removeCustomCapturePackage,
  setBankAccountMapping,
  setCapturePrefs,
  type CaptureMode,
  type CapturePrefs,
} from '@/lib/transactionCapture/prefs';
import {
  clearCaptureDiagnostics,
  listCaptureDiagnostics,
  listPendingCapture,
  subscribeCaptureQueue,
  type CaptureDiagnosticEvent,
} from '@/lib/transactionCapture/store';
import type { ParsedNotification } from '@/lib/transactionCapture/types';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function oemTipKey(family: string | undefined) {
  switch (family) {
    case 'samsung':
      return 'capture.oem.samsung';
    case 'xiaomi':
      return 'capture.oem.xiaomi';
    case 'vivo':
      return 'capture.oem.vivo';
    case 'oppo':
      return 'capture.oem.oppo';
    case 'huawei':
      return 'capture.oem.huawei';
    case 'transsion':
      return 'capture.oem.transsion';
    case 'google':
      return 'capture.oem.google';
    default:
      return 'capture.oem.generic';
  }
}

const SAMPLE_ALERTS: { label: string; packageName: string; title: string; text: string }[] = [
  {
    label: 'SadaPay spend',
    packageName: 'com.sadapay.app',
    title: 'SadaPay',
    text: 'You spent PKR 1,450.50 at Foodpanda using card ending 4218. Available balance: PKR 22,500.00',
  },
  {
    label: 'UBL Raast received',
    packageName: 'app.com.brd',
    title: 'UBL',
    text: 'PKR 1,000 received from MAHA AAMIR IAA* in your UBL A/C *4125 on 10-DEC-2026 21:46 via your Raast ID.',
  },
  {
    label: 'SadaPay promo (ignored)',
    packageName: 'com.sadapay.app',
    title: 'SadaPay',
    text: 'One Raast transfer and your card is live for Netflix, bills, even splitting a meal. Takes 60 seconds.',
  },
  {
    label: 'OTP (blocked)',
    packageName: 'com.hbl.android.hblmobilebanking',
    title: 'HBL Mobile',
    text: 'Your One Time Password (OTP) is 482910 for Rs. 5,000 transaction. Do not share.',
  },
];

export default function TransactionCaptureScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { user, isGuest } = useAuth();
  const router = useRouter();

  const [prefs, setPrefs] = useState<CapturePrefs | null>(null);
  const [health, setHealth] = useState<ListenerHealth | null>(null);
  const [nativeOk, setNativeOk] = useState(false);
  const [installedPkgs, setInstalledPkgs] = useState<Set<string>>(new Set());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [diagnostics, setDiagnostics] = useState<CaptureDiagnosticEvent[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [showAllBanks, setShowAllBanks] = useState(false);
  const [mappingBank, setMappingBank] = useState<CaptureBank | null>(null);
  const [customPkgDraft, setCustomPkgDraft] = useState('');
  const [customLabelDraft, setCustomLabelDraft] = useState('');
  const [customAccountId, setCustomAccountId] = useState<string | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);

  const [showTester, setShowTester] = useState(false);
  const [testPkg, setTestPkg] = useState(SAMPLE_ALERTS[0]!.packageName);
  const [testTitle, setTestTitle] = useState(SAMPLE_ALERTS[0]!.title);
  const [testText, setTestText] = useState(SAMPLE_ALERTS[0]!.text);
  const [testPreview, setTestPreview] = useState<ParsedNotification | null>(null);
  const [showDiag, setShowDiag] = useState(false);

  const actionBusyRef = useRef(false);

  const refresh = useCallback(async () => {
    if (!user || isGuest) return;
    try {
      const [p, h, ok, accts, pending, diag] = await Promise.all([
        getCapturePrefs(user.id),
        getCaptureListenerHealth(),
        isCaptureNativeAvailable(),
        listAccounts(false).catch(() => [] as Account[]),
        listPendingCapture(user.id).catch(() => []),
        listCaptureDiagnostics(user.id).catch(() => []),
      ]);
      setPrefs(p);
      setHealth(h);
      setNativeOk(ok);
      setAccounts(accts);
      setPendingCount(pending.length);
      setDiagnostics(diag);
      if (ok) {
        const customPkgs = p.customPackages.map((c) => c.packageName);
        const found = await getInstalledBankPackages(customPkgs);
        setInstalledPkgs(new Set(found.map((x) => x.toLowerCase())));
      }
    } finally {
      setRefreshing(false);
    }
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
      return subscribeCaptureQueue(() => {
        if (!user || isGuest) return;
        void listPendingCapture(user.id).then((rows) => setPendingCount(rows.length));
        void listCaptureDiagnostics(user.id).then(setDiagnostics);
      });
    }, [refresh, user, isGuest])
  );

  // Refresh immediately when user returns from Android Notification Access / Battery settings.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh();
      }
    });
    return () => sub.remove();
  }, [refresh]);

  const { installedBanks, otherBanks } = useMemo(() => {
    const inst: CaptureBank[] = [];
    const rest: CaptureBank[] = [];
    for (const bank of CAPTURE_BANKS) {
      const isInst = bank.packages.some((p) => installedPkgs.has(p.toLowerCase()));
      if (isInst) inst.push(bank);
      else rest.push(bank);
    }
    return { installedBanks: inst, otherBanks: rest };
  }, [installedPkgs]);

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHero
          title={t('capture.title', 'Transaction capture')}
          subtitle="Automatic bank alert tracking"
          compact
          showBack
        />
        <GuestLocked
          title="Transaction capture needs an account"
          body="Create a Wallex account to capture bank alerts and map them to your wallets."
        />
      </View>
    );
  }

  async function patchPrefs(next: Partial<CapturePrefs>) {
    if (!user || actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      const merged = await setCapturePrefs(next, user.id);
      setPrefs(merged);
      if (next.enabled || next.captureSms || next.captureGmail) {
        await refreshAndScanCapture(user.id).catch(() => 0);
        await refresh();
      }
    } finally {
      actionBusyRef.current = false;
    }
  }

  function isBankLinked(bankId: string) {
    if (!prefs) return true;
    if (isListeningToAllBuiltInBanks(prefs)) return true;
    return prefs.linkedBankIds.includes(bankId);
  }

  async function toggleBank(bankId: string) {
    if (!prefs) return;
    const allIds = CAPTURE_BANKS.map((b) => b.id);
    const listeningAll = isListeningToAllBuiltInBanks(prefs);
    let next: string[];
    if (listeningAll) {
      next = allIds.filter((id) => id !== bankId);
    } else if (prefs.linkedBankIds.includes(bankId)) {
      next = prefs.linkedBankIds.filter((id) => id !== bankId);
    } else {
      next = [...prefs.linkedBankIds, bankId];
    }
    const allSelected = next.length === allIds.length;
    await patchPrefs({
      useAllBuiltInBanks: allSelected,
      linkedBankIds: allSelected ? [] : next,
    });
  }

  async function onMapAccount(bankId: string, accountId: string | null) {
    if (!user) return;
    const merged = await setBankAccountMapping(bankId, accountId, user.id);
    setPrefs(merged);
    setMappingBank(null);
  }

  async function onAddCustomApp() {
    if (!user) return;
    try {
      const merged = await addCustomCapturePackage(
        {
          packageName: customPkgDraft,
          label: customLabelDraft || customPkgDraft,
          accountId: customAccountId ?? undefined,
        },
        user.id
      );
      setPrefs(merged);
      setCustomPkgDraft('');
      setCustomLabelDraft('');
      setCustomAccountId(null);
      setShowCustomForm(false);
      showMessage('Added', 'Wallex will now listen to notifications from this app.');
    } catch (err) {
      showMessage('Invalid package', err instanceof Error ? err.message : 'Check the package ID.');
    }
  }

  async function onRemoveCustomApp(packageName: string) {
    if (!user) return;
    const merged = await removeCustomCapturePackage(packageName, user.id);
    setPrefs(merged);
  }

  async function onOpenNotificationAccess() {
    if (!accessOn) {
      const agreed = await confirmAction(
        'Notification Access disclosure',
        'Wallex reads notifications ONLY from the banking and wallet apps you choose, directly on your device, to detect transaction amounts and log them in your ledger.\n\nPersonal messages, chats, OTPs, and non-banking notifications are ignored and never uploaded.',
        { confirmLabel: 'Continue to Settings', cancelLabel: 'Not now' }
      );
      if (!agreed) return;
    }
    await safeLaunch(openNotificationAccessSettings, 'Android build required');
  }

  async function onReconnect() {
    if (actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      const ok = await requestRebindCaptureListener();
      if (user) await refreshAndScanCapture(user.id);
      await refresh();
      showMessage(
        ok ? 'Reconnect requested' : 'Open Android settings',
        ok
          ? 'Android was asked to rebind Wallex’s notification listener. If it stays sleeping, toggle Notification access off and on once.'
          : 'Toggle Notification access off and back on in Android settings.'
      );
    } finally {
      actionBusyRef.current = false;
    }
  }

  async function onScanNow() {
    if (!user || actionBusyRef.current) return;
    actionBusyRef.current = true;
    try {
      const count = await refreshAndScanCapture(user.id);
      await refresh();
      showMessage(
        'Scan complete',
        count > 0
          ? `Processed ${count} bank alert${count === 1 ? '' : 's'}.`
          : 'No new bank alerts waiting in the status bar.'
      );
    } finally {
      actionBusyRef.current = false;
    }
  }

  async function onRunPreview() {
    if (!user) return;
    const bundle = await getCaptureParseBundle(user.id);
    const parsed = parseBankNotification(testText, {
      categoryKeywords: bundle.categoryKeywords,
      transferKeywords: bundle.transferKeywords,
      atmKeywords: bundle.atmKeywords,
      blockedKeywords: bundle.blockedKeywords,
      packageName: testPkg,
      title: testTitle,
    });
    setTestPreview(parsed);
  }

  async function onSendTestToQueue() {
    if (!user) return;
    try {
      await simulateBankNotification(
        user.id,
        { packageName: testPkg, title: testTitle, text: testText },
        { forceReview: true }
      );
      await refresh();
      showMessage('Sent to pipeline', 'Check Balance checks or Recent capture log below.');
    } catch (err) {
      showMessage('Could not test', err instanceof Error ? err.message : 'Try again.');
    }
  }

  async function safeLaunch(fn: () => Promise<void>, fallbackTitle: string) {
    try {
      await fn();
    } catch (err) {
      showMessage(fallbackTitle, err instanceof Error ? err.message : 'Use an Android build.');
    }
  }

  const accessOn = Boolean(health?.accessGranted);
  const serviceBound = Boolean(health?.serviceBound);
  const oemLabel = [health?.brand || health?.manufacturer, health?.model].filter(Boolean).join(' ');
  const oemTip = t(
    oemTipKey(health?.family),
    'Allow unrestricted battery and autostart for Wallex so bank alerts are not missed.'
  );

  const modes: { key: CaptureMode; label: string; hint: string }[] = [
    {
      key: 'review',
      label: t('capture.modeReview', 'Always review (balance check)'),
      hint: 'Every bank alert waits in Balance checks so you can inspect or edit before saving.',
    },
    {
      key: 'auto',
      label: t('capture.modeAuto', 'Auto-save when confident'),
      hint: 'Saves automatically when amount, direction, and a matching Wallex bank account are clear. Everything else safely queues in Balance checks.',
    },
  ];

  const statusTone = !accessOn
    ? {
        dot: colors.danger,
        title: t('capture.accessOff', 'Notification access off'),
        sub: 'Grant Notification access so Wallex can hear bank alerts.',
      }
    : serviceBound
      ? {
          dot: colors.success,
          title: 'Listener live & connected',
          sub: prefs?.enabled
            ? `Listening live for ${[
                'bank apps',
                prefs.captureSms ? 'SMS' : null,
                prefs.captureGmail ? 'Gmail' : null,
              ]
                .filter(Boolean)
                .join(', ')}.`
            : 'Access is granted. Turn on Enable capture below.',
        }
      : {
          dot: '#F59E0B',
          title: 'Access granted · listener sleeping',
          sub: 'Android temporarily unbound the listener. Tap Reconnect or open Battery settings.',
        };

  const renderBankRow = (bank: CaptureBank, index: number, total: number, isInstalled: boolean) => {
    const linked = isBankLinked(bank.id);
    const mappedId = prefs?.bankAccountMap[bank.id];
    const mappedAccount = mappedId ? accounts.find((a) => a.id === mappedId) : null;
    const primaryPkg =
      bank.packages.find((p) => installedPkgs.has(p.toLowerCase())) ?? bank.packages[0];

    return (
      <View
        key={bank.id}
        style={[
          styles.bankRowWrap,
          index < total - 1 && {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.border,
          },
        ]}>
        <Pressable onPress={() => void toggleBank(bank.id)} style={styles.bankRow}>
          <AccountIcon name={bank.label} kind="bank" size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: 15 }} numberOfLines={1}>
                {bank.label}
              </Text>
              {isInstalled ? (
                <View style={[styles.smallBadge, { backgroundColor: colors.primarySoft }]}>
                  <Text style={{ color: colors.primary, fontSize: 10, fontWeight: '800' }}>
                    Installed
                  </Text>
                </View>
              ) : null}
            </View>
            <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 2 }} numberOfLines={1}>
              {primaryPkg}
            </Text>
          </View>
          <FontAwesome
            name={linked ? 'check-circle' : 'circle-o'}
            size={20}
            color={linked ? colors.primary : colors.textMuted}
          />
        </Pressable>
        {linked ? (
          <Pressable
            onPress={() => setMappingBank(bank)}
            style={[
              styles.mapChip,
              { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
            ]}>
            <FontAwesome name="link" size={11} color={colors.primary} />
            <Text
              style={{ color: colors.textMuted, fontSize: 12, fontWeight: '600', flex: 1 }}
              numberOfLines={1}>
              {mappedAccount ? `Mapped to: ${mappedAccount.name}` : 'Account: Auto-match by name'}
            </Text>
            <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>Change</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const visibleBanks =
    installedBanks.length > 0 && !showAllBanks ? installedBanks : CAPTURE_BANKS;

  return (
    <KeyboardScreen
      backgroundColor={colors.background}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void (user ? refreshAndScanCapture(user.id) : Promise.resolve()).finally(refresh);
          }}
          tintColor={colors.primary}
        />
      }>
      <ScreenHero
        title={t('capture.title', 'Transaction capture')}
        subtitle="Automatic bank alert tracking for Wallex"
        compact
        showBack
      />

      <View style={styles.inner}>
        {/* Health & Access Card */}
        <Card style={styles.card}>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: statusTone.dot }]} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                {statusTone.title}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2, lineHeight: 17 }}>
                {statusTone.sub}
              </Text>
            </View>
          </View>

          <PrimaryButton
            label={t('capture.openSettings', 'Open Android settings')}
            onPress={() => void onOpenNotificationAccess()}
            gradient
          />

          {accessOn && nativeOk ? (
            <View style={styles.actionSplit}>
              {!serviceBound ? (
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    label="Reconnect"
                    onPress={() => void onReconnect()}
                    variant="ghost"
                  />
                </View>
              ) : null}
              <View style={{ flex: 1 }}>
                <PrimaryButton
                  label="Scan alerts now"
                  onPress={() => void onScanNow()}
                  variant="ghost"
                />
              </View>
            </View>
          ) : null}

          {pendingCount > 0 ? (
            <Pressable
              onPress={() => router.push('/balance-checks' as Href)}
              style={[
                styles.pendingStrip,
                { backgroundColor: colors.primarySoft, borderColor: colors.primary },
              ]}>
              <FontAwesome name="inbox" size={14} color={colors.primary} />
              <Text style={{ color: colors.text, fontWeight: '700', flex: 1, fontSize: 13 }}>
                {pendingCount} bank alert{pendingCount === 1 ? '' : 's'} waiting in Balance checks
              </Text>
              <Text style={{ color: colors.primary, fontWeight: '800' }}>Review ›</Text>
            </Pressable>
          ) : null}
        </Card>

        {/* Master Switch */}
        <Card style={[styles.card, { marginTop: 12 }]}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                Enable capture
              </Text>
              <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13, lineHeight: 18 }}>
                Filtered right inside Android — unrelated notifications are never stored or read.
              </Text>
            </View>
            <Switch
              value={Boolean(prefs?.enabled)}
              onValueChange={(v) => void patchPrefs({ enabled: v })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>
        </Card>

        {/* Optional SMS & Gmail Notification Sources */}
        <Text style={[styles.section, { color: colors.text }]}>Extra alert sources</Text>
        <Card style={styles.card}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                Detect SMS bank notifications
              </Text>
              <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 12, lineHeight: 17 }}>
                Reads bank alert notifications from your Messages app (no SMS permission needed).
                Personal chats are ignored, and duplicates with bank apps are automatically merged.
              </Text>
            </View>
            <Switch
              value={Boolean(prefs?.captureSms)}
              disabled={!prefs?.enabled}
              onValueChange={(v) => void patchPrefs({ captureSms: v })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                Detect Gmail bank notifications
              </Text>
              <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 12, lineHeight: 17 }}>
                Reads bank transaction alerts from Gmail notifications. Personal emails are ignored,
                and transactions already captured via your bank app or SMS are never double-counted.
              </Text>
            </View>
            <Switch
              value={Boolean(prefs?.captureGmail)}
              disabled={!prefs?.enabled}
              onValueChange={(v) => void patchPrefs({ captureGmail: v })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#fff"
            />
          </View>
        </Card>

        {/* Mode Selector */}
        <Text style={[styles.section, { color: colors.text }]}>Mode</Text>
        <Card style={styles.card}>
          <View style={styles.chipCol}>
            {modes.map((m) => {
              const selected = (prefs?.mode ?? 'review') === m.key;
              return (
                <Pressable
                  key={m.key}
                  onPress={() => void patchPrefs({ mode: m.key })}
                  style={[
                    styles.modeChip,
                    {
                      backgroundColor: selected ? colors.primarySoft : colors.backgroundAlt,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}>
                    <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14 }}>
                      {m.label}
                    </Text>
                    {selected ? <FontAwesome name="check" size={14} color={colors.primary} /> : null}
                  </View>
                  <Text
                    style={{ color: colors.textMuted, fontSize: 12, marginTop: 4, lineHeight: 17 }}>
                    {m.hint}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        {/* Linked Apps (Installed First) */}
        <View style={styles.sectionRow}>
          <Text style={[styles.section, { color: colors.text, marginTop: 0, marginBottom: 0 }]}>
            {t('capture.linkedApps', 'Linked apps')}
          </Text>
          {installedBanks.length > 0 ? (
            <Pressable onPress={() => setShowAllBanks((v) => !v)} hitSlop={8}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                {showAllBanks
                  ? `Installed only (${installedBanks.length})`
                  : `Show all (${CAPTURE_BANKS.length})`}
              </Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={{ color: colors.textMuted, marginBottom: 10, fontSize: 13, lineHeight: 18 }}>
          {installedBanks.length > 0
            ? `Found ${installedBanks.length} banking app${installedBanks.length === 1 ? '' : 's'} installed on this phone. Map each bank to a Wallex wallet for exact auto-saving.`
            : 'All known Pakistani banks are enabled by default. Uncheck apps you do not want to listen to.'}
        </Text>

        <Card style={[styles.card, { paddingVertical: 4 }]}>
          {visibleBanks.map((bank, index) =>
            renderBankRow(
              bank,
              index,
              visibleBanks.length,
              bank.packages.some((p) => installedPkgs.has(p.toLowerCase()))
            )
          )}
          {installedBanks.length > 0 && !showAllBanks && otherBanks.length > 0 ? (
            <Pressable onPress={() => setShowAllBanks(true)} style={styles.expandRow}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                + Show {otherBanks.length} more supported banks
              </Text>
            </Pressable>
          ) : null}
        </Card>

        {/* Custom Android Packages */}
        <Card style={[styles.card, { marginTop: 12 }]}>
          <View style={styles.sectionRowNoMargin}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14 }}>
              Custom bank / fintech apps
            </Text>
            <Pressable onPress={() => setShowCustomForm((v) => !v)} hitSlop={8}>
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 13 }}>
                {showCustomForm ? 'Close' : '+ Add app'}
              </Text>
            </Pressable>
          </View>
          {prefs?.customPackages.length ? (
            <View style={{ marginTop: 10, gap: 8 }}>
              {prefs.customPackages.map((c) => {
                const mapped = c.accountId ? accounts.find((a) => a.id === c.accountId) : null;
                return (
                  <View
                    key={c.packageName}
                    style={[
                      styles.customRow,
                      { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                    ]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                        {c.label}
                      </Text>
                      <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                        {c.packageName}
                        {mapped ? ` · ${mapped.name}` : ''}
                      </Text>
                    </View>
                    <Pressable onPress={() => void onRemoveCustomApp(c.packageName)} hitSlop={8}>
                      <FontAwesome name="trash-o" size={16} color={colors.danger} />
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 6 }}>
              Add any other finance app package ID (e.g. Wise, Payoneer, Mashreq).
            </Text>
          )}
          {showCustomForm ? (
            <View style={{ marginTop: 12 }}>
              <Label>App name</Label>
              <Field
                value={customLabelDraft}
                onChangeText={setCustomLabelDraft}
                placeholder="e.g. Wise"
              />
              <Label>Android package ID</Label>
              <Field
                value={customPkgDraft}
                onChangeText={setCustomPkgDraft}
                placeholder="e.g. com.transferwise.android"
                autoCapitalize="none"
                autoCorrect={false}
              />
              {accounts.length > 0 ? (
                <>
                  <Label>Linked Wallex account (optional)</Label>
                  <View style={styles.sampleWrap}>
                    <Pressable
                      onPress={() => setCustomAccountId(null)}
                      style={[
                        styles.sampleChip,
                        {
                          backgroundColor:
                            customAccountId === null ? colors.primary : colors.backgroundAlt,
                          borderColor: customAccountId === null ? colors.primary : colors.border,
                        },
                      ]}>
                      <Text
                        style={{
                          color: customAccountId === null ? '#fff' : colors.text,
                          fontSize: 12,
                          fontWeight: '700',
                        }}>
                        Auto-match
                      </Text>
                    </Pressable>
                    {accounts.map((a) => {
                      const sel = customAccountId === a.id;
                      return (
                        <Pressable
                          key={a.id}
                          onPress={() => setCustomAccountId(a.id)}
                          style={[
                            styles.sampleChip,
                            {
                              backgroundColor: sel ? colors.primary : colors.backgroundAlt,
                              borderColor: sel ? colors.primary : colors.border,
                            },
                          ]}>
                          <Text
                            style={{
                              color: sel ? '#fff' : colors.text,
                              fontSize: 12,
                              fontWeight: '700',
                            }}>
                            {a.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}
              <PrimaryButton label="Save custom app" onPress={() => void onAddCustomApp()} gradient />
            </View>
          ) : null}
        </Card>

        {/* Background Reliability */}
        <Text style={[styles.section, { color: colors.text }]}>
          {t('capture.backgroundTitle', 'Let Wallex run in the background')}
        </Text>
        <Card style={styles.card}>
          <Text style={{ color: colors.textMuted, lineHeight: 20, marginBottom: 10 }}>
            {t(
              'capture.backgroundBody',
              'Phone makers (Samsung, Xiaomi, Vivo, Realme, Infinix, and others) often sleep apps. Keep capture awake with the buttons below.'
            )}
          </Text>
          {oemLabel ? (
            <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 8, fontSize: 13 }}>
              {t('capture.oemDetected', 'Detected phone')}: {oemLabel}
            </Text>
          ) : null}
          <Text style={{ color: colors.textMuted, lineHeight: 20, marginBottom: 14 }}>{oemTip}</Text>
          <PrimaryButton
            label={t('capture.battery', 'Battery settings')}
            onPress={() => void safeLaunch(openBatteryOptimizationSettings, 'Could not open')}
          />
          <View style={{ height: 10 }} />
          <PrimaryButton
            label={t('capture.autostart', 'Autostart settings')}
            onPress={() => void safeLaunch(openAutostartSettings, 'Could not open')}
            variant="ghost"
          />
        </Card>

        {/* Diagnostics & Dev Parser Tester */}
        <Text style={[styles.section, { color: colors.text }]}>Capture activity</Text>
        <Card style={styles.card}>
          {__DEV__ ? (
            <>
              <Pressable onPress={() => setShowTester((v) => !v)} style={styles.diagToggle}>
                <FontAwesome name="flask" size={14} color={colors.primary} />
                <Text style={{ color: colors.text, fontWeight: '800', flex: 1 }}>
                  Test notification parser (dev)
                </Text>
                <FontAwesome
                  name={showTester ? 'chevron-up' : 'chevron-down'}
                  size={12}
                  color={colors.textMuted}
                />
              </Pressable>

              {showTester ? (
                <View style={{ marginTop: 12 }}>
                  <View style={styles.sampleWrap}>
                    {SAMPLE_ALERTS.map((s) => (
                      <Pressable
                        key={s.label}
                        onPress={() => {
                          setTestPkg(s.packageName);
                          setTestTitle(s.title);
                          setTestText(s.text);
                          setTestPreview(null);
                        }}
                        style={[
                          styles.sampleChip,
                          { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                        ]}>
                        <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700' }}>
                          {s.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                  <Label>Sample alert text</Label>
                  <Field
                    value={testText}
                    onChangeText={setTestText}
                    multiline
                    style={{ minHeight: 72, textAlignVertical: 'top' }}
                  />
                  <View style={styles.actionSplit}>
                    <View style={{ flex: 1 }}>
                      <PrimaryButton
                        label="Preview parse"
                        onPress={() => void onRunPreview()}
                        variant="ghost"
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <PrimaryButton
                        label="Send to queue"
                        onPress={() => void onSendTestToQueue()}
                        gradient
                      />
                    </View>
                  </View>

                  {testPreview ? (
                    <View
                      style={[
                        styles.previewBox,
                        { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                      ]}>
                      <Text style={{ color: colors.text, fontWeight: '800', fontSize: 13 }}>
                        {testPreview.blocked
                          ? `BLOCKED (${testPreview.blockReason})`
                          : `${testPreview.direction.toUpperCase()} · ${testPreview.amount ?? 'No amount'} · ${testPreview.category}`}
                      </Text>
                      {!testPreview.blocked ? (
                        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>
                          Confidence: {Math.round(testPreview.confidence * 100)}% · Rail:{' '}
                          {testPreview.rail.toUpperCase()}
                          {testPreview.merchantHint ? ` · Counterparty: ${testPreview.merchantHint}` : ''}
                          {testPreview.reportedBalance != null
                            ? ` · Ignored bal: ${testPreview.reportedBalance}`
                            : ''}
                          {testPreview.feeAmount != null ? ` · Fee: ${testPreview.feeAmount}` : ''}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}

              <View style={[styles.divider, { backgroundColor: colors.border }]} />
            </>
          ) : null}

          <Pressable onPress={() => setShowDiag((v) => !v)} style={styles.diagToggle}>
            <FontAwesome name="list-alt" size={14} color={colors.primary} />
            <Text style={{ color: colors.text, fontWeight: '800', flex: 1 }}>
              Recent capture log ({diagnostics.length})
            </Text>
            <FontAwesome
              name={showDiag ? 'chevron-up' : 'chevron-down'}
              size={12}
              color={colors.textMuted}
            />
          </Pressable>

          {showDiag ? (
            <View style={{ marginTop: 12, gap: 8 }}>
              {diagnostics.length === 0 ? (
                <Text style={{ color: colors.textMuted, fontSize: 12 }}>
                  No alerts recorded yet. Every bank notification decision (saved, queued, blocked,
                  or skipped) appears here.
                </Text>
              ) : (
                <>
                  {diagnostics.slice(0, 15).map((d) => (
                    <View
                      key={d.id}
                      style={[
                        styles.diagRow,
                        { backgroundColor: colors.backgroundAlt, borderColor: colors.border },
                      ]}>
                      <View
                        style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                        <Text
                          style={{ color: colors.text, fontWeight: '700', fontSize: 12, flex: 1 }}
                          numberOfLines={1}>
                          {d.bankLabel || d.title} · {d.outcome.toUpperCase()}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 11 }}>
                          {format(new Date(d.at), 'HH:mm')}
                        </Text>
                      </View>
                      <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                        {d.detail}
                      </Text>
                    </View>
                  ))}
                  <Pressable
                    onPress={() => user && void clearCaptureDiagnostics(user.id).then(refresh)}
                    style={{ alignSelf: 'flex-end', paddingVertical: 4 }}>
                    <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 12 }}>
                      Clear log
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : null}
        </Card>

        {Platform.OS !== 'android' || !nativeOk ? (
          <Text style={{ color: colors.textMuted, marginTop: 16, fontSize: 13, lineHeight: 19 }}>
            Live notification capture is available in the Android app build.
          </Text>
        ) : null}
      </View>

      {/* Bank -> Wallex Account Mapping Modal */}
      <Modal
        visible={Boolean(mappingBank)}
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        animationType="slide"
        onRequestClose={() => setMappingBank(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setMappingBank(null)}>
          <Pressable
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            onPress={(e) => e.stopPropagation()}>
            <Text style={{ color: colors.text, fontWeight: '800', fontSize: 18 }}>
              Map {mappingBank?.label} to Wallex account
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 4, marginBottom: 14 }}>
              Transactions captured from {mappingBank?.label} will default to this wallet.
            </Text>
            <ScrollView style={{ maxHeight: 320 }}>
              <Pressable
                onPress={() => mappingBank && void onMapAccount(mappingBank.id, null)}
                style={[styles.modalOption, { borderBottomColor: colors.border }]}>
                <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>
                  Auto-match by account name
                </Text>
                {mappingBank && !prefs?.bankAccountMap[mappingBank.id] ? (
                  <FontAwesome name="check" size={14} color={colors.primary} />
                ) : null}
              </Pressable>
              {accounts.map((a) => {
                const selected = mappingBank
                  ? prefs?.bankAccountMap[mappingBank.id] === a.id
                  : false;
                return (
                  <Pressable
                    key={a.id}
                    onPress={() => mappingBank && void onMapAccount(mappingBank.id, a.id)}
                    style={[styles.modalOption, { borderBottomColor: colors.border }]}>
                    <AccountIcon name={a.name} kind={a.kind} size={26} iconPath={a.icon_path} />
                    <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>{a.name}</Text>
                    {selected ? (
                      <FontAwesome name="check" size={14} color={colors.primary} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={{ marginTop: 14 }}>
              <PrimaryButton label="Close" onPress={() => setMappingBank(null)} variant="ghost" />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 48, marginTop: -8 },
  card: { borderRadius: 18 },
  section: { marginTop: 22, marginBottom: 10, fontSize: 16, fontWeight: '800' },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 22,
    marginBottom: 8,
  },
  sectionRowNoMargin: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginBottom: 14 },
  statusDot: { width: 11, height: 11, borderRadius: 6, marginTop: 4 },
  actionSplit: { flexDirection: 'row', gap: 10, marginTop: 10 },
  pendingStrip: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  switchRow: { flexDirection: 'row', alignItems: 'center' },
  chipCol: { gap: 10 },
  modeChip: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  bankRowWrap: { paddingVertical: 12 },
  bankRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  smallBadge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  mapChip: {
    marginTop: 8,
    marginLeft: 42,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  expandRow: { alignItems: 'center', paddingVertical: 14 },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  diagToggle: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 14 },
  sampleWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  sampleChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  previewBox: {
    marginTop: 12,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  diagRow: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    padding: 10,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    paddingBottom: 30,
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
