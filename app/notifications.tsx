import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { GuestLocked } from '@/components/GuestLocked';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';
import {
  clearInbox,
  listInboxNotifications,
  markAllInboxRead,
  markInboxRead,
  subscribeInbox,
  type InboxNotification,
} from '@/lib/notificationInbox';
import { confirmAction } from '@/lib/uiFeedback';

function formatWhen(iso: string) {
  try {
    return format(parseISO(iso), 'MMM d · h:mm a');
  } catch {
    return iso;
  }
}

export default function NotificationsScreen() {
  const colors = Colors[useColorScheme()];
  const { isGuest } = useAuth();
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems(await listInboxNotifications());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load notifications.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (isGuest) {
        setItems([]);
        setLoading(false);
        return;
      }
      void load();
      return subscribeInbox(() => {
        void load();
      });
    }, [load, isGuest])
  );

  if (isGuest) {
    return (
      <>
        <Stack.Screen options={{ title: 'Notifications' }} />
        <GuestLocked
          title="Notifications need an account"
          body="Reminders and alerts stay with your signed-in account. Guest mode does not share that inbox."
        />
      </>
    );
  }

  async function onClear() {
    const ok = await confirmAction('Clear inbox?', 'This removes saved notifications for this account on this phone.', {
      confirmLabel: 'Clear',
    });
    if (!ok) return;
    await clearInbox();
    await load();
  }

  if (loading) return <LoadingView />;

  const unread = items.filter((i) => !i.read).length;

  return (
    <>
      <Stack.Screen options={{ title: 'Notifications' }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void load();
              }}
              tintColor={colors.primary}
            />
          }>
          <View style={styles.toolbar}>
            <Text style={[styles.sub, { color: colors.textMuted }]}>
              {items.length === 0
                ? 'Budget alerts, loan reminders, and daily check-ins appear here.'
                : unread > 0
                  ? `${unread} unread`
                  : 'All caught up'}
            </Text>
            <View style={styles.toolbarActions}>
              {unread > 0 ? (
                <Pressable onPress={() => void markAllInboxRead().then(load)} hitSlop={8}>
                  <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>
                    Mark all read
                  </Text>
                </Pressable>
              ) : null}
              {items.length > 0 ? (
                <Pressable onPress={() => void onClear()} hitSlop={8}>
                  <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>Clear</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <ErrorText message={error} />

          {items.length === 0 ? (
            <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                <FontAwesome name="bell" size={26} color={colors.primary} />
              </View>
              <EmptyState
                title="No notifications yet"
                body="When a reminder or alert arrives, you’ll see it listed here — including ones you already opened."
              />
              <PrimaryButton
                label="Refresh"
                onPress={() => void load()}
                variant="ghost"
                style={{ marginHorizontal: 8 }}
              />
            </View>
          ) : (
            items.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => void markInboxRead(item.id).then(load)}
                style={[
                  styles.card,
                  {
                    backgroundColor: colors.card,
                    borderColor: item.read ? colors.border : colors.primary,
                    opacity: item.read ? 0.92 : 1,
                  },
                ]}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: item.read ? colors.border : colors.primary },
                  ]}
                />
                <View style={styles.meta}>
                  <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
                    {item.title}
                  </Text>
                  {item.body ? (
                    <Text style={[styles.body, { color: colors.textMuted }]} numberOfLines={3}>
                      {item.body}
                    </Text>
                  ) : null}
                  <Text style={[styles.when, { color: colors.textMuted }]}>
                    {formatWhen(item.createdAt)}
                    {item.kind ? ` · ${item.kind}` : ''}
                  </Text>
                </View>
              </Pressable>
            ))
          )}
        </ScrollView>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  toolbar: {
    marginBottom: 14,
    gap: 8,
  },
  toolbarActions: {
    flexDirection: 'row',
    gap: 16,
    alignItems: 'center',
  },
  sub: { fontSize: 13, fontWeight: '600', lineHeight: 18 },
  emptyCard: {
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 20,
    alignItems: 'center',
  },
  emptyIcon: {
    width: 60,
    height: 60,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  card: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 5,
  },
  meta: { flex: 1 },
  title: { fontSize: 15, fontWeight: '800' },
  body: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  when: { fontSize: 11, fontWeight: '600', marginTop: 8 },
});
