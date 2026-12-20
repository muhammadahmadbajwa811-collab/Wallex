import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format } from 'date-fns';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AccountIcon } from '@/components/AccountIcon';
import { CategoryPicker } from '@/components/CategoryPicker';
import { GuestLocked } from '@/components/GuestLocked';
import { KeyboardScreen } from '@/components/KeyboardScreen';
import { ScreenHero } from '@/components/ScreenHero';
import { Card, EmptyState, Field, Label, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import type { Account } from '@/constants/Banks';
import { INCOME_CATEGORY_NAMES } from '@/constants/Categories';
import Colors from '@/constants/Colors';
import { listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { useLanguage } from '@/lib/i18n';
import { parseMoneyInput } from '@/lib/ledgerMath';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { refreshAndScanCapture } from '@/lib/transactionCapture';
import {
  confirmCaptureItem,
  defaultTxTypeForItem,
  dismissCaptureItem,
  matchAccountForBank,
} from '@/lib/transactionCapture/apply';
import { addUserBlockedKeyword, getCapturePrefs } from '@/lib/transactionCapture/prefs';
import {
  clearAutoSavedHistory,
  clearCaptureHistory,
  listCaptureQueue,
  subscribeCaptureQueue,
  type CaptureQueueItem,
} from '@/lib/transactionCapture/store';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

type FilterTab = 'pending' | 'auto_saved' | 'history';

type EditDraft = {
  type: 'expense' | 'income' | 'transfer';
  amount: string;
  fee: string;
  accountId: string | null;
  toAccountId: string | null;
  category: string;
  note: string;
};

function formatPostWhen(item: CaptureQueueItem): string {
  try {
    return format(new Date(item.postTime || Date.parse(item.createdAt)), 'MMM d · h:mm a');
  } catch {
    return '';
  }
}

export default function BalanceChecksScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { user, isGuest } = useAuth();
  const { formatMoney } = useCurrency();
  const router = useRouter();

  const [tab, setTab] = useState<FilterTab>('pending');
  const [allItems, setAllItems] = useState<CaptureQueueItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [bankAccountMap, setBankAccountMap] = useState<Record<string, string>>({});
  const [customPackages, setCustomPackages] = useState<{ packageName: string; accountId?: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);

  const busyRef = useRef(false);

  const load = useCallback(async () => {
    if (!user || isGuest) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      const [rows, accts, prefs] = await Promise.all([
        listCaptureQueue(user.id),
        listAccounts(false).catch(() => [] as Account[]),
        getCapturePrefs(user.id),
      ]);
      setAllItems(rows);
      setAccounts(accts);
      setBankAccountMap(prefs.bankAccountMap);
      setCustomPackages(prefs.customPackages);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user, isGuest]);

  useFocusEffect(
    useCallback(() => {
      void load();
      return subscribeCaptureQueue(() => {
        void load();
      });
    }, [load])
  );

  const resolveMatchedAccount = useCallback(
    (item: CaptureQueueItem): Account | null => {
      const customPkg = customPackages.find(
        (c) => c.packageName === item.packageName.toLowerCase()
      );
      return matchAccountForBank({
        accounts,
        bankId: item.parsed.bankId,
        bankLabel: item.parsed.bankLabel,
        packageName: item.packageName,
        bankAccountMap,
        customPackageAccountId: customPkg?.accountId,
        allowFallback: false,
      });
    },
    [accounts, bankAccountMap, customPackages]
  );

  const pendingItems = useMemo(
    () => allItems.filter((i) => i.status === 'pending'),
    [allItems]
  );
  const autoItems = useMemo(
    () => allItems.filter((i) => i.status === 'auto_saved'),
    [allItems]
  );
  const historyItems = useMemo(
    () => allItems.filter((i) => i.status === 'confirmed' || i.status === 'dismissed'),
    [allItems]
  );

  const confirmablePending = useMemo(() => {
    return pendingItems.filter((item) => {
      if (item.parsed.amount == null || item.parsed.amount <= 0) return false;
      const acct = resolveMatchedAccount(item);
      if (!acct) return false;
      const txType = defaultTxTypeForItem(item);
      if (txType === 'transfer') {
        const toId = item.suggestedToAccountId;
        if (!toId || toId === acct.id) return false;
        if (!accounts.some((a) => a.id === toId && !a.is_archived)) return false;
      }
      return true;
    });
  }, [pendingItems, resolveMatchedAccount, accounts]);

  const visibleItems =
    tab === 'pending' ? pendingItems : tab === 'auto_saved' ? autoItems : historyItems;

  if (isGuest) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScreenHero
          title={t('balance.title', 'Balance checks')}
          subtitle="Review, edit, or confirm captured bank alerts"
          compact
          showBack
        />
        <GuestLocked
          title="Balance checks need an account"
          body="Sign in to review and confirm captured bank notifications."
        />
      </View>
    );
  }

  function startEdit(item: CaptureQueueItem) {
    let matched: Account | null = resolveMatchedAccount(item);
    if (!matched && item.suggestedAccountId) {
      matched = accounts.find((a) => a.id === item.suggestedAccountId) ?? null;
    }
    if (!matched) {
      matched = matchAccountForBank({
        accounts,
        bankId: item.parsed.bankId,
        bankLabel: item.parsed.bankLabel,
        packageName: item.packageName,
        bankAccountMap,
        allowFallback: true,
      });
    }

    const txType = defaultTxTypeForItem(item);
    const defaultTo =
      item.suggestedToAccountId && item.suggestedToAccountId !== matched?.id
        ? item.suggestedToAccountId
        : accounts.find((a) => a.id !== matched?.id)?.id ?? null;

    const rawCat = item.parsed.category && item.parsed.category !== 'Transfer'
      ? item.parsed.category
      : '';
    const defaultCategory =
      txType === 'income'
        ? INCOME_CATEGORY_NAMES.has(rawCat)
          ? rawCat
          : 'Other'
        : rawCat && !INCOME_CATEGORY_NAMES.has(rawCat)
          ? rawCat
          : 'Other';

    setEditingId(item.id);
    setDraft({
      type: txType,
      amount: item.parsed.amount != null ? String(item.parsed.amount) : '',
      fee: item.parsed.feeAmount != null ? String(item.parsed.feeAmount) : '',
      accountId: matched?.id ?? accounts[0]?.id ?? null,
      toAccountId: txType === 'transfer' ? defaultTo : null,
      category: defaultCategory,
      note: item.parsed.merchantHint || '',
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setDraft(null);
  }

  async function onConfirm(item: CaptureQueueItem, customDraft?: EditDraft | null) {
    if (!user || busyRef.current) return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      const liveAccounts = accounts.length ? accounts : await listAccounts(false);
      if (customDraft) {
        const amt = parseMoneyInput(customDraft.amount);
        const fee = customDraft.fee.trim() ? parseMoneyInput(customDraft.fee) : 0;
        if (amt == null || !Number.isFinite(amt) || amt <= 0) {
          throw new Error('Enter a valid amount greater than zero.');
        }
        if (fee == null || !Number.isFinite(fee) || fee < 0) {
          throw new Error('Enter a valid fee or leave it blank.');
        }
        await confirmCaptureItem({
          userId: user.id,
          item,
          accounts: liveAccounts,
          typeOverride: customDraft.type,
          amountOverride: amt,
          feeOverride: fee,
          accountIdOverride: customDraft.accountId ?? undefined,
          toAccountIdOverride: customDraft.toAccountId ?? undefined,
          categoryOverride: customDraft.category,
          noteOverride: customDraft.note,
        });
        cancelEdit();
      } else {
        const matched = resolveMatchedAccount(item);
        const txType = defaultTxTypeForItem(item);
        await confirmCaptureItem({
          userId: user.id,
          item,
          accounts: liveAccounts,
          typeOverride: txType,
          accountIdOverride: matched?.id,
          toAccountIdOverride:
            txType === 'transfer' ? (item.suggestedToAccountId ?? undefined) : undefined,
        });
      }
      showMessage('Confirmed', 'Transaction saved in Wallex.');
      await load();
    } catch (err) {
      showMessage('Could not confirm', err instanceof Error ? err.message : 'Try again.');
      await load();
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function onConfirmAll() {
    if (!user || busyRef.current) return;
    if (confirmablePending.length === 0) {
      showMessage(
        'Accounts needed',
        'Add the missing bank account or tap the edit icon to pick a wallet first.'
      );
      return;
    }

    const skippedCount = pendingItems.length - confirmablePending.length;
    const ok = await confirmAction(
      `Confirm ${confirmablePending.length} transaction${confirmablePending.length === 1 ? '' : 's'}?`,
      skippedCount > 0
        ? `${confirmablePending.length} matched alert${confirmablePending.length === 1 ? '' : 's'} will be saved now. ${skippedCount} alert${skippedCount === 1 ? '' : 's'} still need an account linked.`
        : `All ${confirmablePending.length} pending bank alerts will be recorded in your Wallex accounts.`,
      { confirmLabel: 'Confirm all' }
    );
    if (!ok) return;

    busyRef.current = true;
    setConfirmingAll(true);
    let confirmed = 0;
    let failed = 0;
    try {
      let liveAccounts = await listAccounts(false).catch(() => accounts);
      for (const item of confirmablePending) {
        try {
          const customPkg = customPackages.find(
            (c) => c.packageName === item.packageName.toLowerCase()
          );
          const matched = matchAccountForBank({
            accounts: liveAccounts,
            bankId: item.parsed.bankId,
            bankLabel: item.parsed.bankLabel,
            packageName: item.packageName,
            bankAccountMap,
            customPackageAccountId: customPkg?.accountId,
            allowFallback: false,
          });
          if (!matched) {
            failed += 1;
            continue;
          }
          const txType = defaultTxTypeForItem(item);
          await confirmCaptureItem({
            userId: user.id,
            item,
            accounts: liveAccounts,
            typeOverride: txType,
            accountIdOverride: matched.id,
            toAccountIdOverride:
              txType === 'transfer' ? (item.suggestedToAccountId ?? undefined) : undefined,
          });
          confirmed += 1;
          // Refresh balances between sequential confirmations so sufficient-funds checks stay accurate.
          liveAccounts = await listAccounts(false).catch(() => liveAccounts);
        } catch {
          failed += 1;
        }
      }
      cancelEdit();
      await load();
      if (confirmed > 0 && failed === 0 && skippedCount === 0) {
        showMessage(
          'All confirmed',
          `Saved ${confirmed} transaction${confirmed === 1 ? '' : 's'} to Wallex.`
        );
      } else {
        const parts = [`Saved ${confirmed}`];
        if (failed > 0) parts.push(`${failed} could not confirm`);
        if (skippedCount > 0) parts.push(`${skippedCount} need an account`);
        showMessage('Confirm all finished', parts.join(' · ') + '.');
      }
    } finally {
      busyRef.current = false;
      setConfirmingAll(false);
    }
  }

  async function onDismiss(item: CaptureQueueItem) {
    if (!user || busyRef.current) return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      await dismissCaptureItem(item.id, user.id, item.fingerprint);
      if (editingId === item.id) cancelEdit();
      await load();
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function onBlockFromItem(item: CaptureQueueItem) {
    if (!user || busyRef.current) return;
    const candidate = (item.parsed.merchantHint || item.title || '').trim();
    if (!candidate) return;
    const ok = await confirmAction(
      'Block alerts like this?',
      `Add “${candidate}” to Blocked keywords and dismiss this alert?`,
      { confirmLabel: 'Block & dismiss', destructive: true }
    );
    if (!ok) return;
    busyRef.current = true;
    setBusyId(item.id);
    try {
      await addUserBlockedKeyword(candidate, user.id);
      await dismissCaptureItem(item.id, user.id, item.fingerprint);
      if (editingId === item.id) cancelEdit();
      showMessage('Blocked', `Future alerts containing “${candidate}” will be ignored.`);
      await load();
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function onClearHistory() {
    if (!user || busyRef.current) return;
    const ok = await confirmAction(
      'Clear history?',
      'Removes confirmed and dismissed alerts from this list. Your saved Wallex transactions stay untouched.',
      { confirmLabel: 'Clear', destructive: true }
    );
    if (!ok) return;
    busyRef.current = true;
    try {
      await clearCaptureHistory(user.id);
      await load();
    } finally {
      busyRef.current = false;
    }
  }

  async function onClearAutoSaved() {
    if (!user || busyRef.current) return;
    const ok = await confirmAction(
      'Clear auto-saved list?',
      'Removes auto-saved alert records from this tab. Your recorded transactions stay untouched.',
      { confirmLabel: 'Clear', destructive: true }
    );
    if (!ok) return;
    busyRef.current = true;
    try {
      await clearAutoSavedHistory(user.id);
      await load();
    } finally {
      busyRef.current = false;
    }
  }

  if (loading) return <LoadingView />;

  const tabOptions: { key: FilterTab; label: string; count: number }[] = [
    { key: 'pending', label: 'Pending', count: pendingItems.length },
    { key: 'auto_saved', label: 'Auto-saved', count: autoItems.length },
    { key: 'history', label: 'History', count: historyItems.length },
  ];

  return (
    <KeyboardScreen
      backgroundColor={colors.background}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void (user ? refreshAndScanCapture(user.id) : Promise.resolve()).finally(load);
          }}
          tintColor={colors.primary}
        />
      }>
      <ScreenHero
        title={t('balance.title', 'Balance checks')}
        subtitle="Review, edit, or confirm captured bank alerts"
        compact
        showBack
      />

      <View style={styles.inner}>
        {/* Tabs */}
        <View style={styles.tabRow}>
          {tabOptions.map((opt) => {
            const active = tab === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => {
                  setTab(opt.key);
                  cancelEdit();
                }}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? colors.primary : colors.card,
                    borderColor: active ? colors.primary : colors.border,
                  },
                ]}>
                <Text
                  style={{
                    color: active ? '#fff' : colors.text,
                    fontWeight: '700',
                    fontSize: 12,
                  }}>
                  {opt.label} ({opt.count})
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Confirm All Action Bar on Pending tab */}
        {tab === 'pending' && pendingItems.length > 0 ? (
          <View
            style={[
              styles.bulkBar,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 14 }}>
                {confirmablePending.length > 0
                  ? `${confirmablePending.length} of ${pendingItems.length} ready`
                  : 'Link bank account to confirm'}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 2 }}>
                {confirmablePending.length > 0
                  ? 'Confirm all matched transactions in one tap.'
                  : 'Add missing banks below or tap edit on any alert.'}
              </Text>
            </View>
            <Pressable
              onPress={() => void onConfirmAll()}
              disabled={confirmingAll || confirmablePending.length === 0}
              style={({ pressed }) => [
                styles.confirmAllBtn,
                {
                  backgroundColor:
                    confirmablePending.length > 0 ? colors.primary : colors.backgroundAlt,
                  opacity:
                    confirmingAll || confirmablePending.length === 0
                      ? 0.5
                      : pressed
                        ? 0.85
                        : 1,
                },
              ]}>
              <FontAwesome
                name="check"
                size={12}
                color={confirmablePending.length > 0 ? '#fff' : colors.textMuted}
              />
              <Text
                style={{
                  color: confirmablePending.length > 0 ? '#fff' : colors.textMuted,
                  fontWeight: '800',
                  fontSize: 13,
                }}>
                {confirmingAll ? 'Saving…' : 'Confirm all'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {tab === 'auto_saved' && autoItems.length > 0 ? (
          <Pressable onPress={() => void onClearAutoSaved()} style={{ alignSelf: 'flex-end' }}>
            <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>
              Clear auto-saved
            </Text>
          </Pressable>
        ) : null}

        {tab === 'history' && historyItems.length > 0 ? (
          <Pressable onPress={() => void onClearHistory()} style={{ alignSelf: 'flex-end' }}>
            <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>
              Clear history
            </Text>
          </Pressable>
        ) : null}

        {visibleItems.length === 0 ? (
          <Card style={styles.card}>
            <EmptyState
              icon="check-circle"
              title={
                tab === 'pending'
                  ? t('balance.empty', 'Nothing to verify')
                  : tab === 'auto_saved'
                    ? 'No auto-saved alerts yet'
                    : 'No history yet'
              }
              body={
                tab === 'pending'
                  ? t(
                      'balance.emptyBody',
                      'When a bank alert needs confirmation, it shows up here. Pull down to scan status bar alerts.'
                    )
                  : 'Captured bank notifications appear here once processed.'
              }
            />
            {tab === 'pending' ? (
              <PrimaryButton
                label="Transaction capture settings"
                onPress={() => router.push('/transaction-capture' as Href)}
                variant="ghost"
              />
            ) : null}
          </Card>
        ) : (
          visibleItems.map((item) => {
            const amount = item.parsed.amount;
            const busy = busyId === item.id || confirmingAll;
            const isEditing = editingId === item.id && draft != null;
            const matchedAccount = resolveMatchedAccount(item);
            const toAccount = item.suggestedToAccountId
              ? accounts.find((a) => a.id === item.suggestedToAccountId && !a.is_archived) ?? null
              : null;
            const defaultType = defaultTxTypeForItem(item);
            const directionColor =
              defaultType === 'income'
                ? colors.success
                : defaultType === 'transfer'
                  ? colors.primary
                  : colors.danger;
            const canInstantConfirm =
              amount != null &&
              amount > 0 &&
              Boolean(matchedAccount) &&
              (defaultType !== 'transfer' ||
                (Boolean(toAccount) && toAccount?.id !== matchedAccount?.id));

            return (
              <Card key={item.id} style={styles.card}>
                <View style={styles.cardTop}>
                  <AccountIcon name={item.parsed.bankLabel || item.title} kind="bank" size={36} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text
                      style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}
                      numberOfLines={1}>
                      {item.parsed.bankLabel || item.title || 'Bank alert'}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 1 }}>
                      {formatPostWhen(item)}
                      {(item.sourceChannel ?? item.parsed.sourceChannel) === 'sms'
                        ? ' · SMS'
                        : (item.sourceChannel ?? item.parsed.sourceChannel) === 'gmail'
                          ? ' · Gmail'
                          : ''}
                      {item.parsed.rail && item.parsed.rail !== 'unknown'
                        ? ` · ${item.parsed.rail.toUpperCase()}`
                        : ''}
                    </Text>
                  </View>
                  <View style={[styles.dirPill, { backgroundColor: `${directionColor}1F` }]}>
                    <Text style={{ color: directionColor, fontWeight: '800', fontSize: 11 }}>
                      {defaultType === 'income'
                        ? 'INCOME'
                        : defaultType === 'transfer'
                          ? 'TRANSFER'
                          : 'EXPENSE'}
                    </Text>
                  </View>
                </View>

                {item.parsed.merchantHint ? (
                  <View style={styles.counterpartyRow}>
                    <FontAwesome
                      name={defaultType === 'income' ? 'arrow-down' : 'arrow-up'}
                      size={11}
                      color={directionColor}
                    />
                    <Text
                      style={{ color: colors.text, fontWeight: '700', fontSize: 13, flex: 1 }}
                      numberOfLines={1}>
                      {defaultType === 'income'
                        ? `From ${item.parsed.merchantHint}`
                        : `To ${item.parsed.merchantHint}`}
                    </Text>
                  </View>
                ) : null}

                <Text
                  style={{ color: colors.textMuted, marginTop: 8, lineHeight: 19, fontSize: 13 }}
                  numberOfLines={isEditing ? 6 : 3}>
                  {item.body || item.title}
                </Text>

                {item.isSelfTransferCandidate ? (
                  <View style={[styles.noticeBanner, { backgroundColor: colors.primarySoft }]}>
                    <FontAwesome name="exchange" size={12} color={colors.primary} />
                    <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700', flex: 1 }}>
                      {matchedAccount && toAccount
                        ? `Self-transfer: ${matchedAccount.name} → ${toAccount.name} (receiving alert merged).`
                        : 'Self-transfer between your banks detected (receiving alert merged). Tap edit to verify accounts.'}
                    </Text>
                  </View>
                ) : null}

                {item.status === 'pending' && !matchedAccount && item.parsed.bankLabel ? (
                  <Pressable
                    onPress={() =>
                      router.push(
                        `/account-form?preset=${encodeURIComponent(item.parsed.bankLabel!)}&fromCapture=${encodeURIComponent(item.id)}` as Href
                      )
                    }
                    style={({ pressed }) => [
                      styles.addBankBanner,
                      {
                        backgroundColor: colors.primarySoft,
                        borderColor: colors.primary,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <FontAwesome name="plus-circle" size={14} color={colors.primary} />
                    <Text style={{ color: colors.text, fontSize: 12, fontWeight: '700', flex: 1 }}>
                      {item.parsed.bankLabel} isn’t in your Wallex accounts yet. Tap to add it.
                    </Text>
                    <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '800' }}>
                      Add ›
                    </Text>
                  </Pressable>
                ) : null}

                {item.lastError ? (
                  <View style={[styles.noticeBanner, { backgroundColor: 'rgba(239,68,68,0.12)' }]}>
                    <FontAwesome name="exclamation-circle" size={13} color={colors.danger} />
                    <Text style={{ color: colors.danger, fontSize: 12, fontWeight: '700', flex: 1 }}>
                      {item.lastError}
                    </Text>
                  </View>
                ) : null}

                {!isEditing ? (
                  <>
                    <View style={styles.metaRow}>
                      <View>
                        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 19 }}>
                          {amount != null ? formatMoney(amount) : 'Amount missing'}
                        </Text>
                        {item.parsed.feeAmount ? (
                          <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 2 }}>
                            + Fee {formatMoney(item.parsed.feeAmount)}
                          </Text>
                        ) : null}
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 13 }}>
                          {defaultType === 'transfer' ? 'Transfer' : item.parsed.category || 'Other'}
                        </Text>
                        <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 2 }}>
                          {defaultType === 'transfer' && matchedAccount && toAccount
                            ? `${matchedAccount.name} → ${toAccount.name}`
                            : matchedAccount
                              ? matchedAccount.name
                              : 'Account not linked'}
                        </Text>
                      </View>
                    </View>

                    {item.parsed.reportedBalance != null ? (
                      <Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 6 }}>
                        Bank reported balance: {formatMoney(item.parsed.reportedBalance)} (ignored for spend)
                      </Text>
                    ) : null}

                    {item.status === 'pending' ? (
                      <View style={styles.actions}>
                        <View style={{ flex: 1 }}>
                          <PrimaryButton
                            label="Confirm"
                            onPress={() => {
                              if (canInstantConfirm) {
                                void onConfirm(item);
                              } else if (!matchedAccount && item.parsed.bankLabel && accounts.length === 0) {
                                router.push(
                                  `/account-form?preset=${encodeURIComponent(item.parsed.bankLabel)}&fromCapture=${encodeURIComponent(item.id)}` as Href
                                );
                              } else {
                                startEdit(item);
                              }
                            }}
                            loading={busy}
                            gradient
                          />
                        </View>
                        <Pressable
                          accessibilityLabel="Edit alert details"
                          onPress={() => startEdit(item)}
                          disabled={busy}
                          style={[styles.iconBtn, { borderColor: colors.border }]}>
                          <FontAwesome name="pencil" size={14} color={colors.text} />
                        </Pressable>
                        <Pressable
                          accessibilityLabel="Block similar alerts"
                          onPress={() => void onBlockFromItem(item)}
                          disabled={busy}
                          style={[styles.iconBtn, { borderColor: colors.border }]}>
                          <FontAwesome name="ban" size={14} color={colors.textMuted} />
                        </Pressable>
                        <Pressable
                          accessibilityLabel="Dismiss alert"
                          onPress={() => void onDismiss(item)}
                          disabled={busy}
                          style={[styles.iconBtn, { borderColor: colors.border }]}>
                          <FontAwesome name="times" size={15} color={colors.danger} />
                        </Pressable>
                      </View>
                    ) : (
                      <View style={styles.statusFoot}>
                        <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '700' }}>
                          Status: {item.status.replace('_', ' ')}
                        </Text>
                        {item.expenseId && !item.expenseId.startsWith('transfer_') ? (
                          <Pressable
                            onPress={() =>
                              router.push(
                                `/transaction-detail?id=${encodeURIComponent(item.expenseId!)}` as Href
                              )
                            }>
                            <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 12 }}>
                              View transaction ›
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    )}
                  </>
                ) : (
                  <View style={[styles.editBox, { borderTopColor: colors.border }]}>
                    <Label>Type</Label>
                    <View style={styles.typeRow}>
                      {(['expense', 'income', 'transfer'] as const).map((tp) => {
                        const active = draft.type === tp;
                        return (
                          <Pressable
                            key={tp}
                            onPress={() =>
                              setDraft((d) => {
                                if (!d) return d;
                                let nextCat = d.category;
                                if (tp === 'income' && !INCOME_CATEGORY_NAMES.has(nextCat)) {
                                  nextCat = 'Other';
                                } else if (
                                  tp === 'expense' &&
                                  INCOME_CATEGORY_NAMES.has(nextCat) &&
                                  nextCat !== 'Other'
                                ) {
                                  nextCat = 'Other';
                                }
                                const nextTo =
                                  tp === 'transfer'
                                    ? d.toAccountId && d.toAccountId !== d.accountId
                                      ? d.toAccountId
                                      : accounts.find((a) => a.id !== d.accountId)?.id ?? null
                                    : null;
                                return {
                                  ...d,
                                  type: tp,
                                  category: nextCat,
                                  toAccountId: nextTo,
                                };
                              })
                            }
                            style={[
                              styles.typeChip,
                              {
                                backgroundColor: active ? colors.primary : colors.backgroundAlt,
                                borderColor: active ? colors.primary : colors.border,
                              },
                            ]}>
                            <Text
                              style={{
                                color: active ? '#fff' : colors.text,
                                fontWeight: '700',
                                fontSize: 12,
                              }}>
                              {tp === 'expense'
                                ? 'Expense'
                                : tp === 'income'
                                  ? 'Income'
                                  : 'Transfer'}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    <Label>Amount</Label>
                    <Field
                      value={draft.amount}
                      onChangeText={(v) => setDraft((d) => (d ? { ...d, amount: v } : d))}
                      keyboardType="decimal-pad"
                      placeholder="0"
                    />

                    <Label>Bank fee / tax (optional)</Label>
                    <Field
                      value={draft.fee}
                      onChangeText={(v) => setDraft((d) => (d ? { ...d, fee: v } : d))}
                      keyboardType="decimal-pad"
                      placeholder="0"
                    />

                    <Label>{draft.type === 'transfer' ? 'From account' : 'Account'}</Label>
                    <View style={styles.chipWrap}>
                      {accounts.map((a) => {
                        const sel = draft.accountId === a.id;
                        return (
                          <Pressable
                            key={a.id}
                            onPress={() =>
                              setDraft((d) => {
                                if (!d) return d;
                                const nextTo =
                                  d.type === 'transfer' && d.toAccountId === a.id
                                    ? accounts.find((other) => other.id !== a.id)?.id ?? null
                                    : d.toAccountId;
                                return { ...d, accountId: a.id, toAccountId: nextTo };
                              })
                            }
                            style={[
                              styles.acctChip,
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
                            <Text
                              style={{
                                color: sel ? 'rgba(255,255,255,0.85)' : colors.textMuted,
                                fontSize: 10,
                                fontWeight: '600',
                                marginTop: 1,
                              }}>
                              {formatMoney(a.balance)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {draft.type === 'transfer' ? (
                      <>
                        <Label>To account</Label>
                        <View style={styles.chipWrap}>
                          {accounts
                            .filter((a) => a.id !== draft.accountId)
                            .map((a) => {
                              const sel = draft.toAccountId === a.id;
                              return (
                                <Pressable
                                  key={a.id}
                                  onPress={() =>
                                    setDraft((d) => (d ? { ...d, toAccountId: a.id } : d))
                                  }
                                  style={[
                                    styles.acctChip,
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
                                  <Text
                                    style={{
                                      color: sel ? 'rgba(255,255,255,0.85)' : colors.textMuted,
                                      fontSize: 10,
                                      fontWeight: '600',
                                      marginTop: 1,
                                    }}>
                                    {formatMoney(a.balance)}
                                  </Text>
                                </Pressable>
                              );
                            })}
                        </View>
                      </>
                    ) : (
                      <>
                        <Label>Category</Label>
                        <CategoryPicker
                          value={draft.category}
                          onChange={(cat) => setDraft((d) => (d ? { ...d, category: cat } : d))}
                          type={draft.type}
                        />
                      </>
                    )}

                    <Label>Sender / merchant / note</Label>
                    <Field
                      value={draft.note}
                      onChangeText={(v) => setDraft((d) => (d ? { ...d, note: v } : d))}
                      placeholder="Sender, merchant, or description"
                    />

                    <View style={styles.actions}>
                      <View style={{ flex: 1 }}>
                        <PrimaryButton
                          label="Confirm"
                          onPress={() => void onConfirm(item, draft)}
                          loading={busy}
                          gradient
                        />
                      </View>
                      <Pressable
                        onPress={cancelEdit}
                        disabled={busy}
                        style={[styles.cancelBtn, { borderColor: colors.border }]}>
                        <Text style={{ color: colors.textMuted, fontWeight: '700' }}>Cancel</Text>
                      </Pressable>
                    </View>
                  </View>
                )}
              </Card>
            );
          })
        )}
      </View>
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 48, marginTop: -8, gap: 12 },
  tabRow: { flexDirection: 'row', gap: 8 },
  tabChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  bulkBar: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  confirmAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  card: { borderRadius: 18 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dirPill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  counterpartyRow: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  noticeBanner: {
    marginTop: 10,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addBankBanner: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  iconBtn: {
    width: 44,
    height: 44,
    borderWidth: 1,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  statusFoot: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  editBox: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  typeRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  typeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  acctChip: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
