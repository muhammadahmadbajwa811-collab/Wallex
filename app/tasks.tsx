import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFocusEffect, useRouter } from 'expo-router';
import { format, parseISO } from 'date-fns';
import { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BouncePressable, SlideUpView } from '@/components/Motion';
import { ScreenHero } from '@/components/ScreenHero';
import {
  EmptyState,
  ErrorText,
  LoadingView,
  PrimaryButton,
} from '@/components/ui';
import type { AppColors } from '@/constants/Colors';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useCurrency } from '@/lib/currency';
import { GuestLocked } from '@/components/GuestLocked';
import { useAuth } from '@/lib/auth';
import { deleteTask, listTasks, toggleTaskDone, type FinancialTask } from '@/lib/tasks';
import { friendlyDbError } from '@/lib/profiles';
import { cacheGet } from '@/lib/sessionCache';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

function formatDueDate(due: string | null) {
  if (!due) return 'No due date';
  return format(parseISO(due), 'MMM d, yyyy');
}

function TaskRow({
  task,
  colors,
  formatMoney,
  onToggle,
  onDelete,
  isLast,
}: {
  task: FinancialTask;
  colors: AppColors;
  formatMoney: (n: number) => string;
  onToggle: () => void;
  onDelete: () => void;
  isLast?: boolean;
}) {
  return (
    <View
      style={[
        styles.row,
        !isLast && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.border,
        },
      ]}>
      <BouncePressable
        onPress={onToggle}
        style={[styles.checkbox, { backgroundColor: colors.primarySoft }]}>
        <FontAwesome
          name={task.is_done ? 'check-square' : 'square-o'}
          size={20}
          color={task.is_done ? colors.primary : colors.primary}
        />
      </BouncePressable>
      <View style={styles.taskBody}>
        <Text
          style={[
            styles.taskTitle,
            { color: colors.text },
            task.is_done && styles.taskDone,
          ]}>
          {task.title}
        </Text>
        <Text style={{ color: colors.textMuted, fontSize: 13, marginTop: 2 }}>
          {formatDueDate(task.due_date)}
          {task.amount != null ? ` · ${formatMoney(task.amount)}` : ''}
        </Text>
        {task.note ? (
          <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 4 }}>{task.note}</Text>
        ) : null}
      </View>
      <Pressable
        onPress={onDelete}
        hitSlop={8}
        style={[styles.deleteBtn, { backgroundColor: colors.backgroundAlt }]}>
        <FontAwesome name="trash-o" size={16} color={colors.danger} />
      </Pressable>
    </View>
  );
}

export default function TasksScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { formatMoney } = useCurrency();
  const { isGuest } = useAuth();
  const cachedTasks = cacheGet<FinancialTask[]>('tasks');
  const [tasks, setTasks] = useState<FinancialTask[]>(cachedTasks ?? []);
  const [loading, setLoading] = useState(cachedTasks === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const data = await listTasks();
      setTasks(data);
    } catch (err) {
      setError(friendlyDbError(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const { upcoming, done } = useMemo(() => {
    const open = tasks.filter((t) => !t.is_done);
    const completed = tasks.filter((t) => t.is_done);
    return { upcoming: open, done: completed };
  }, [tasks]);

  async function onToggle(task: FinancialTask) {
    try {
      await toggleTaskDone(task.id, !task.is_done);
      load();
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    }
  }

  async function onDelete(task: FinancialTask) {
    const ok = await confirmAction('Delete task', `Remove "${task.title}"?`);
    if (!ok) return;
    try {
      await deleteTask(task.id);
      load();
    } catch (err) {
      showMessage('Error', friendlyDbError(err));
    }
  }

  if (isGuest) {
    return (
      <GuestLocked
        title="Tasks need an account"
        body="Reminders and to-dos sync after you create an account."
      />
    );
  }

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
            tintColor={colors.primary}
          />
        }>
        <ScreenHero title="Tasks" subtitle="Financial reminders and to-dos" compact showBack>
          <Text style={styles.heroLabel}>Upcoming</Text>
          <Text style={styles.heroValue}>{upcoming.length}</Text>
          {done.length > 0 ? (
            <Text style={styles.heroMeta}>
              {done.length} completed
            </Text>
          ) : null}
        </ScreenHero>

        <View style={styles.body}>
          <PrimaryButton label="Add task" onPress={() => router.push('/task-form')} gradient />

          <ErrorText message={error} />

          {tasks.length === 0 ? (
            <EmptyState
              title="No tasks yet"
              body="Add reminders for bills, payments, or money chores."
            />
          ) : (
            <>
              {upcoming.length === 0 ? (
                <View style={[styles.emptyCard, { backgroundColor: colors.card }]}>
                  <Text style={{ color: colors.textMuted, textAlign: 'center', fontWeight: '600' }}>
                    All caught up!
                  </Text>
                </View>
              ) : (
                <>
                  <Text style={[styles.section, { color: colors.text }]}>Upcoming</Text>
                  <View style={[styles.listCard, { backgroundColor: colors.card }]}>
                    {upcoming.map((task, index) => (
                      <SlideUpView key={task.id} index={Math.min(index, 8)} delay={30}>
                        <TaskRow
                          task={task}
                          colors={colors}
                          formatMoney={formatMoney}
                          onToggle={() => onToggle(task)}
                          onDelete={() => onDelete(task)}
                          isLast={index === upcoming.length - 1}
                        />
                      </SlideUpView>
                    ))}
                  </View>
                </>
              )}

              {done.length > 0 ? (
                <>
                  <Text style={[styles.section, { color: colors.text }]}>Done</Text>
                  <View style={[styles.listCard, { backgroundColor: colors.card, opacity: 0.9 }]}>
                    {done.map((task, index) => (
                      <TaskRow
                        key={task.id}
                        task={task}
                        colors={colors}
                        formatMoney={formatMoney}
                        onToggle={() => onToggle(task)}
                        onDelete={() => onDelete(task)}
                        isLast={index === done.length - 1}
                      />
                    ))}
                  </View>
                </>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 40 },
  heroLabel: {
    color: 'rgba(255,255,255,0.85)',
    marginTop: 18,
    fontSize: 13,
    fontWeight: '600',
  },
  heroValue: {
    color: '#fff',
    fontSize: 36,
    fontWeight: '800',
    marginTop: 4,
    letterSpacing: -0.5,
  },
  heroMeta: {
    color: 'rgba(255,255,255,0.75)',
    marginTop: 6,
    fontSize: 13,
    fontWeight: '500',
  },
  body: { paddingHorizontal: 16, marginTop: -14, gap: 14 },
  section: { fontSize: 16, fontWeight: '700' },
  listCard: {
    borderRadius: 22,
    paddingHorizontal: 12,
    overflow: 'hidden',
  },
  emptyCard: {
    borderRadius: 22,
    padding: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 14,
    gap: 12,
  },
  checkbox: {
    width: 40,
    height: 40,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  taskBody: { flex: 1 },
  taskTitle: { fontSize: 16, fontWeight: '700' },
  taskDone: { textDecorationLine: 'line-through', opacity: 0.6 },
  deleteBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
});
