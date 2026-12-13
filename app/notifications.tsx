import FontAwesome from '@expo/vector-icons/FontAwesome';
import { format, parseISO } from 'date-fns';
import { Stack, useFocusEffect, useRouter, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';

import { GuestLocked } from '@/components/GuestLocked';
import { EmptyState, ErrorText, LoadingView, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import {
  clearInbox,
  listInboxNotifications,
  markAllInboxRead,
  markInboxRead,
  removeInboxNotification,
  restoreInboxNotification,
  subscribeInbox,
  toggleInboxRead,
  type InboxNotification,
} from '@/lib/notificationInbox';
import { resolveNotificationRoute } from '@/lib/notifications';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { confirmAction } from '@/lib/uiFeedback';

const UNDO_MS = 5000;

function formatWhen(iso: string) {
  try {
    return format(parseISO(iso), 'MMM d · h:mm a');
  } catch {
    return iso;
  }
}

function friendlyKind(kind?: string): string | null {
  switch (kind) {
    case 'loan':
      return 'Loan';
    case 'subscription':
      return 'Subscription';
    case 'bank':
      return 'Bank alert';
    case 'daily':
      return 'Daily check-in';
    case 'reminder':
      return 'Reminder';
    default:
      return null;
  }
}

type UndoState = {
  item: InboxNotification;
  expiresAt: number;
};

function NotificationRow({
  item,
  colors,
  onOpen,
  onToggleRead,
  onDelete,
}: {
  item: InboxNotification;
  colors: {
    text: string;
    textMuted: string;
    card: string;
    border: string;
    primary: string;
    danger: string;
  };
  onOpen: () => void;
  onToggleRead: () => void;
  onDelete: () => void;
}) {
  const swipeRef = useRef<SwipeableMethods | null>(null);
  const kindLabel = friendlyKind(item.kind);

  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      overshootLeft={false}
      overshootRight={false}
      friction={1.8}
      leftThreshold={48}
      rightThreshold={48}
      onSwipeableOpen={(direction) => {
        // In ReanimatedSwipeable: 'right' = swiped left->right (left panel opened);
        // 'left' = swiped right->left (right panel opened).
        if (direction === 'right') {
          onToggleRead();
          swipeRef.current?.close();
        } else if (direction === 'left') {
          swipeRef.current?.close();
          onDelete();
        }
      }}
      renderLeftActions={() => (
        <Pressable
          onPress={() => {
            onToggleRead();
            swipeRef.current?.close();
          }}
          style={[styles.swipeAction, styles.swipeRead, { backgroundColor: '#0D9488' }]}>
          <FontAwesome name={item.read ? 'envelope' : 'check'} size={17} color="#fff" />
          <Text style={styles.swipeLabel}>{item.read ? 'Unread' : 'Read'}</Text>
        </Pressable>
      )}
      renderRightActions={() => (
        <Pressable
          onPress={() => {
            swipeRef.current?.close();
            onDelete();
          }}
          style={[styles.swipeAction, styles.swipeDelete, { backgroundColor: '#DC2626' }]}>
          <FontAwesome name="trash" size={17} color="#fff" />
          <Text style={styles.swipeLabel}>Delete</Text>
        </Pressable>
      )}>
      <Pressable
        onPress={onOpen}
        style={[
          styles.card,
          {
            backgroundColor: colors.card,
            borderColor: item.read ? colors.border : colors.primary,
            opacity: item.read ? 0.92 : 1,
          },
        ]}>
        <View
          style={[styles.dot, { backgroundColor: item.read ? colors.border : colors.primary }]}
        />
        <View style={styles.meta}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
            {item.title}
          </Text>
          {item.body ? (
            <Text style={[styles.body, { color: colors.textMuted }]} numberOfLines={2}>
              {item.body}
            </Text>
          ) : null}
          <Text style={[styles.when, { color: colors.textMuted }]}>
            {formatWhen(item.createdAt)}
            {kindLabel ? ` · ${kindLabel}` : ''}
            {item.read ? '' : ' · Unread'}
          </Text>
        </View>
        <FontAwesome
          name="chevron-right"
          size={12}
          color={colors.textMuted}
          style={{ marginTop: 4 }}
        />
      </Pressable>
    </ReanimatedSwipeable>
  );
}

export default function NotificationsScreen() {
  const scheme = useColorScheme();
  useFocusedStatusBar(scheme === 'dark' ? 'light' : 'dark');
  const colors = Colors[scheme];
  const router = useRouter();
  const { user, isGuest } = useAuth();
  const [items, setItems] = useState<InboxNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<InboxNotification | null>(null);
  const [undo, setUndo] = useState<UndoState | null>(null);
  const [undoLeftMs, setUndoLeftMs] = useState(0);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => {
    if (!undo) {
      setUndoLeftMs(0);
      return;
    }
    const tick = () => {
      const left = Math.max(0, undo.expiresAt - Date.now());
      setUndoLeftMs(left);
      if (left <= 0) setUndo(null);
    };
    tick();
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [undo]);

  useEffect(() => {
    return () => {
      if (undoTimer.current) clearTimeout(undoTimer.current);
    };
  }, []);

  function scheduleUndo(item: InboxNotification) {
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo({ item, expiresAt: Date.now() + UNDO_MS });
    undoTimer.current = setTimeout(() => {
      setUndo(null);
      undoTimer.current = null;
    }, UNDO_MS);
  }

  async function onMarkRead(id: string) {
    try {
      setItems((prev) => prev.map((row) => (row.id === id ? { ...row, read: true } : row)));
      if (detail?.id === id) setDetail({ ...detail, read: true });
      await markInboxRead(id);
    } catch {
      void load();
    }
  }

  async function onToggleRead(id: string) {
    try {
      setItems((prev) => prev.map((row) => (row.id === id ? { ...row, read: !row.read } : row)));
      await toggleInboxRead(id);
    } catch {
      void load();
    }
  }

  async function onDelete(id: string) {
    try {
      const removed = items.find((row) => row.id === id);
      setItems((prev) => prev.filter((row) => row.id !== id));
      if (detail?.id === id) setDetail(null);
      const stored = (await removeInboxNotification(id)) ?? removed;
      if (stored) scheduleUndo(stored);
    } catch {
      void load();
    }
  }

  async function onUndoDelete() {
    if (!undo) return;
    const item = undo.item;
    if (undoTimer.current) {
      clearTimeout(undoTimer.current);
      undoTimer.current = null;
    }
    setUndo(null);
    setItems((prev) => {
      if (prev.some((row) => row.id === item.id)) return prev;
      return [item, ...prev];
    });
    try {
      await restoreInboxNotification(item);
    } catch {
      void load();
    }
  }

  async function onOpen(item: InboxNotification) {
    if (!item.read) await onMarkRead(item.id);
    const directHref = item.actionData
      ? resolveNotificationRoute(item.actionData, user?.id)
      : null;
    if (item.actionData?.action === 'create_account' && directHref) {
      router.push(directHref as Href);
      return;
    }
    setDetail({ ...item, read: true });
  }

  async function onClear() {
    const ok = await confirmAction(
      'Clear inbox?',
      'This removes saved notifications for this account on this phone.',
      { confirmLabel: 'Clear', destructive: true }
    );
    if (!ok) return;
    if (undoTimer.current) clearTimeout(undoTimer.current);
    setUndo(null);
    setDetail(null);
    try {
      await clearInbox();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear inbox.');
    }
  }

  if (isGuest) {
    return (
      <>
        <Stack.Screen options={{ title: 'Notifications' }} />
        <GuestLocked
          title="Notifications need an account"
          body="Reminders and bank alerts stay with your signed-in account. Guest mode does not share that inbox."
        />
      </>
    );
  }

  if (loading) return <LoadingView />;

  const unread = items.filter((i) => !i.read).length;
  const detailRoute = detail?.actionData
    ? resolveNotificationRoute(detail.actionData, user?.id)
    : null;
  const detailKind = friendlyKind(detail?.kind);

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
                ? 'Loan reminders, subscriptions, bank alerts, and daily check-ins appear here.'
                : unread > 0
                  ? `${unread} unread · swipe right for read/unread, left to delete`
                  : 'All caught up · swipe right for unread, left to delete'}
            </Text>
            <View style={styles.toolbarActions}>
              {unread > 0 ? (
                <Pressable
                  onPress={() =>
                    void markAllInboxRead()
                      .then(() => {
                        setItems((prev) => prev.map((row) => ({ ...row, read: true })));
                      })
                      .catch(() => void load())
                  }
                  hitSlop={8}>
                  <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 13 }}>
                    Mark all read
                  </Text>
                </Pressable>
              ) : null}
              {items.length > 0 ? (
                <Pressable onPress={() => void onClear()} hitSlop={8}>
                  <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>
                    Clear
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          <ErrorText message={error} />

          {items.length === 0 ? (
            <View
              style={[
                styles.emptyCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}>
              <View style={[styles.emptyIcon, { backgroundColor: colors.primarySoft }]}>
                <FontAwesome name="bell" size={26} color={colors.primary} />
              </View>
              <EmptyState
                title="No notifications yet"
                body="When a reminder or bank alert arrives, you’ll see it listed here — including ones you already opened."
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
              <View key={item.id} style={styles.rowWrap}>
                <NotificationRow
                  item={item}
                  colors={colors}
                  onOpen={() => void onOpen(item)}
                  onToggleRead={() => void onToggleRead(item.id)}
                  onDelete={() => void onDelete(item.id)}
                />
              </View>
            ))
          )}
        </ScrollView>

        {undo ? (
          <View
            style={[
              styles.undoBar,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}>
            <Text style={[styles.undoText, { color: colors.text }]} numberOfLines={1}>
              Notification deleted · {Math.ceil(undoLeftMs / 1000)}s
            </Text>
            <Pressable onPress={() => void onUndoDelete()} hitSlop={8} style={styles.undoBtn}>
              <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 14 }}>Undo</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Modal
        visible={Boolean(detail)}
        animationType="slide"
        transparent
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => setDetail(null)}>
        <Pressable style={styles.modalBackdrop} onPress={() => setDetail(null)}>
          <Pressable
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            onPress={(e) => e.stopPropagation()}>
            <View style={styles.modalHandle} />
            <Text style={[styles.modalTitle, { color: colors.text }]}>{detail?.title}</Text>
            <Text style={[styles.modalWhen, { color: colors.textMuted }]}>
              {detail ? formatWhen(detail.createdAt) : ''}
              {detailKind ? ` · ${detailKind}` : ''}
            </Text>
            <ScrollView style={styles.modalBodyScroll} bounces={false}>
              <Text style={[styles.modalBody, { color: colors.text }]}>
                {detail?.body?.trim() || 'No extra details for this notification.'}
              </Text>
            </ScrollView>
            <View style={styles.modalActions}>
              {detailRoute ? (
                <PrimaryButton
                  label="Open"
                  onPress={() => {
                    setDetail(null);
                    router.push(detailRoute as Href);
                  }}
                  gradient
                  style={{ flex: 1 }}
                />
              ) : null}
              <PrimaryButton
                label="Close"
                onPress={() => setDetail(null)}
                variant={detailRoute ? 'ghost' : 'primary'}
                style={{ flex: 1 }}
              />
            </View>
            {detail ? (
              <Pressable
                onPress={() => {
                  const id = detail.id;
                  setDetail(null);
                  void onDelete(id);
                }}
                hitSlop={8}
                style={{ alignSelf: 'center', marginTop: 10, paddingVertical: 6 }}>
                <Text style={{ color: colors.danger, fontWeight: '700', fontSize: 13 }}>
                  Delete
                </Text>
              </Pressable>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 88 },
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
  rowWrap: { marginBottom: 10, borderRadius: 16, overflow: 'hidden' },
  card: {
    flexDirection: 'row',
    gap: 12,
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
  },
  swipeAction: {
    width: 88,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  swipeRead: { borderTopLeftRadius: 16, borderBottomLeftRadius: 16 },
  swipeDelete: { borderTopRightRadius: 16, borderBottomRightRadius: 16 },
  swipeLabel: { color: '#fff', fontWeight: '800', fontSize: 12 },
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
  undoBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 20,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  undoText: { flex: 1, fontWeight: '700', fontSize: 13 },
  undoBtn: { paddingHorizontal: 4, paddingVertical: 2 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: '78%',
  },
  modalHandle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(128,128,128,0.35)',
    marginBottom: 14,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', letterSpacing: -0.2 },
  modalWhen: { fontSize: 12, fontWeight: '600', marginTop: 6 },
  modalBodyScroll: { marginTop: 14, maxHeight: 320 },
  modalBody: { fontSize: 15, lineHeight: 22, fontWeight: '500' },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 18 },
});
