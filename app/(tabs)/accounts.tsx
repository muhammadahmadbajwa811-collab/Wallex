import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import type { Account } from '@/constants/Banks';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { archiveAccount, deleteAccount, listAccounts, totalBalance } from '@/lib/accounts';
import { useCurrency } from '@/lib/currency';
import { friendlyDbError } from '@/lib/profiles';

function kindIcon(kind: Account['kind']): React.ComponentProps<typeof FontAwesome>['name'] {
  if (kind === 'cash') return 'money';
  if (kind === 'wallet') return 'mobile';
  if (kind === 'bank') return 'university';
  return 'pencil';
}

export default function AccountsScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuAccount, setMenuAccount] = useState<Account | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await listAccounts();
      setAccounts(data);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load])
  );

  async function onArchive() {
    if (!menuAccount) return;
    setBusy(true);
    try {
      await archiveAccount(menuAccount.id);
      setMenuAccount(null);
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDelete() {
    if (!menuAccount) return;
    setBusy(true);
    try {
      await deleteAccount(menuAccount.id);
      setConfirmDelete(false);
      setMenuAccount(null);
      await load();
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setBusy(false);
    }
  }

  const netWorth = totalBalance(accounts);

  if (loading) return <LoadingView />;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            tintColor="#fff"
          />
        }>
        <ScreenHero title="Wallet" subtitle="Banks, wallets, and cash">
          <Text style={styles.heroNetLabel}>Net worth</Text>
          <Text style={styles.heroNetValue}>{formatMoney(netWorth)}</Text>
        </ScreenHero>

        <View style={styles.body}>
          <View style={styles.actions}>
            <PrimaryButton label="Add account" onPress={() => router.push('/account-form')} gradient />
            <PrimaryButton
              label="Transfer"
              variant="ghost"
              onPress={() => router.push('/transfer-form')}
            />
          </View>

          <ErrorText message={error} />

          {accounts.length === 0 ? (
            <EmptyState
              title="No accounts yet"
              body="Add your first account to track balances across banks and wallets."
            />
          ) : (
            <View style={[styles.listCard, { backgroundColor: colors.card }]}>
              {accounts.map((account, index) => (
                <View
                  key={account.id}
                  style={[
                    styles.row,
                    index < accounts.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.border,
                    },
                  ]}>
                  <View style={[styles.iconWrap, { backgroundColor: colors.primarySoft }]}>
                    <FontAwesome name={kindIcon(account.kind)} size={18} color={colors.primary} />
                  </View>
                  <View style={styles.meta}>
                    <Text style={[styles.name, { color: colors.text }]}>{account.name}</Text>
                    <Text style={[styles.kind, { color: colors.textMuted }]}>{account.kind}</Text>
                  </View>
                  <Text
                    style={[
                      styles.balance,
                      { color: account.balance >= 0 ? colors.text : colors.danger },
                    ]}>
                    {formatMoney(account.balance)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Actions for ${account.name}`}
                    onPress={() => {
                      setConfirmDelete(false);
                      setMenuAccount(account);
                    }}
                    style={({ pressed }) => [
                      styles.moreBtn,
                      {
                        backgroundColor: pressed ? colors.backgroundAlt : colors.primarySoft,
                      },
                    ]}>
                    <FontAwesome name="ellipsis-v" size={16} color={colors.text} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          {accounts.length > 0 ? (
            <Text style={[styles.hint, { color: colors.textMuted }]}>
              Tap ⋮ to archive or delete an account.
            </Text>
          ) : null}
        </View>
      </ScrollView>

      <Modal
        visible={menuAccount != null}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setConfirmDelete(false);
          setMenuAccount(null);
        }}>
        <View style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => {
              setConfirmDelete(false);
              setMenuAccount(null);
            }}
          />
          <View style={[styles.sheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              {menuAccount?.name ?? 'Account'}
            </Text>
            <Text style={[styles.sheetSub, { color: colors.textMuted }]}>
              {confirmDelete
                ? 'This permanently deletes the account. Transactions stay, but lose this account link.'
                : 'Choose an action'}
            </Text>

            {!confirmDelete ? (
              <>
                <PrimaryButton label="Archive" variant="ghost" onPress={onArchive} disabled={busy} />
                <View style={{ height: 10 }} />
                <PrimaryButton
                  label="Delete account"
                  variant="danger"
                  onPress={() => setConfirmDelete(true)}
                  disabled={busy}
                />
                <View style={{ height: 10 }} />
                <PrimaryButton
                  label="Cancel"
                  variant="ghost"
                  onPress={() => setMenuAccount(null)}
                  disabled={busy}
                />
              </>
            ) : (
              <>
                <PrimaryButton
                  label={busy ? 'Deleting…' : 'Yes, delete'}
                  variant="danger"
                  onPress={onDelete}
                  loading={busy}
                />
                <View style={{ height: 10 }} />
                <PrimaryButton
                  label="Back"
                  variant="ghost"
                  onPress={() => setConfirmDelete(false)}
                  disabled={busy}
                />
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  heroNetLabel: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 22,
    fontSize: 13,
    fontWeight: '600',
  },
  heroNetValue: {
    color: '#fff',
    fontSize: 36,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.5,
  },
  body: { paddingHorizontal: 16, marginTop: -16 },
  actions: { gap: 10, marginBottom: 16 },
  listCard: {
    borderRadius: 22,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 6,
    gap: 12,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { flex: 1 },
  name: { fontSize: 16, fontWeight: '700' },
  kind: { fontSize: 12, marginTop: 2, textTransform: 'capitalize' },
  balance: { fontSize: 17, fontWeight: '800' },
  moreBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { fontSize: 12, textAlign: 'center', marginTop: 14 },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    padding: 24,
  },
  sheet: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
  },
  sheetTitle: { fontSize: 20, fontWeight: '800' },
  sheetSub: { fontSize: 14, marginTop: 6, marginBottom: 18, lineHeight: 20 },
});
