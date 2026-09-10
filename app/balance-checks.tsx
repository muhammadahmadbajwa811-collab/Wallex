import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card, EmptyState, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { listAccounts } from '@/lib/accounts';
import { useAuth } from '@/lib/auth';
import { useCurrency } from '@/lib/currency';
import { useLanguage } from '@/lib/i18n';
import { confirmCaptureItem, dismissCaptureItem } from '@/lib/transactionCapture/apply';
import {
  listPendingCapture,
  peekPendingCapture,
  subscribeCaptureQueue,
  type CaptureQueueItem,
} from '@/lib/transactionCapture/store';
import { showMessage } from '@/lib/uiFeedback';

export default function BalanceChecksScreen() {
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { user } = useAuth();
  const { formatMoney } = useCurrency();
  const warm = peekPendingCapture();
  const [items, setItems] = useState<CaptureQueueItem[]>(warm ?? []);
  const [loading, setLoading] = useState(warm == null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setItems(await listPendingCapture());
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      return subscribeCaptureQueue(() => {
        const peek = peekPendingCapture();
        if (peek) setItems(peek);
        else void load();
      });
    }, [load])
  );

  async function onConfirm(item: CaptureQueueItem) {
    if (!user) {
      showMessage('Sign in required', 'Confirm capture after signing in or using guest mode.');
      return;
    }
    setBusyId(item.id);
    try {
      const accounts = await listAccounts(true);
      await confirmCaptureItem({ userId: user.id, item, accounts });
      showMessage('Saved', 'Transaction added from the bank alert.');
      await load();
    } catch (err) {
      showMessage('Could not confirm', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusyId(null);
    }
  }

  async function onDismiss(item: CaptureQueueItem) {
    setBusyId(item.id);
    try {
      await dismissCaptureItem(item.id);
      await load();
    } finally {
      setBusyId(null);
    }
  }

  if (loading) return <LoadingView />;

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('balance.title', 'Balance checks')}
        subtitle="Confirm bank alerts before they become transactions"
        compact
        showBack
      />

      <View style={styles.inner}>
        {items.length === 0 ? (
          <EmptyState
            icon="check-circle"
            title={t('balance.empty', 'Nothing to verify')}
            body={t(
              'balance.emptyBody',
              'When a bank alert needs confirmation, it shows up here.'
            )}
          />
        ) : (
          items.map((item) => {
            const amount = item.parsed.amount;
            const busy = busyId === item.id;
            return (
              <Card key={item.id} style={styles.card}>
                <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
                  {item.parsed.bankLabel || item.title || 'Bank alert'}
                </Text>
                <Text
                  style={{ color: colors.textMuted, marginTop: 6, lineHeight: 19 }}
                  numberOfLines={3}>
                  {item.body || item.title}
                </Text>
                <View style={styles.metaRow}>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>
                    {amount != null ? formatMoney(amount) : 'Amount unknown'}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: 13 }}>
                    {item.parsed.category || 'Other'}
                  </Text>
                </View>
                <View style={styles.actions}>
                  <View style={{ flex: 1 }}>
                    <PrimaryButton
                      label="Confirm"
                      onPress={() => void onConfirm(item)}
                      loading={busy}
                      gradient
                    />
                  </View>
                  <Pressable
                    onPress={() => void onDismiss(item)}
                    disabled={busy}
                    style={[styles.dismissBtn, { borderColor: colors.border }]}>
                    <Text style={{ color: colors.danger, fontWeight: '700' }}>Dismiss</Text>
                  </Pressable>
                </View>
              </Card>
            );
          })
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8, gap: 12 },
  card: { borderRadius: 18 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 },
  dismissBtn: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
});
