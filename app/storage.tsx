import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { getLastOnline, subscribeConnectivity } from '@/lib/connectivity';
import { useLanguage } from '@/lib/i18n';
import {
  isSyncing,
  listPendingSync,
  onStorageModeChanged,
  requestSync,
  subscribeOfflineSync,
} from '@/lib/offline';
import { useFocusedStatusBar } from '@/lib/statusBar';
import {
  STORAGE_MODE_OPTIONS,
  type StorageMode,
  useStorageMode,
} from '@/lib/storageMode';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

export default function StorageScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { user, isGuest } = useAuth();
  const { mode: storageMode, setMode: setStorageModePref } = useStorageMode();
  const router = useRouter();
  const [pendingSync, setPendingSync] = useState(0);
  const [syncingNow, setSyncingNow] = useState(false);
  const [online, setOnline] = useState<boolean | null>(() => getLastOnline());
  const switchingRef = useRef(false);

  useEffect(() => {
    const unsubConn = subscribeConnectivity((state) => setOnline(state));
    if (!user || isGuest) {
      setPendingSync(0);
      return () => unsubConn();
    }
    const refresh = () => {
      setSyncingNow(isSyncing());
      void listPendingSync(user.id).then((items) => setPendingSync(items.length));
    };
    refresh();
    const unsubSync = subscribeOfflineSync(refresh);
    return () => {
      unsubConn();
      unsubSync();
    };
  }, [user, isGuest]);

  async function onStorageChoice(next: StorageMode) {
    if (switchingRef.current) return;
    if (isGuest || !user) {
      showMessage(
        t('settings.confirm.createAccountTitle'),
        t('settings.confirm.createAccountBody')
      );
      return;
    }
    if (next === storageMode) return;
    switchingRef.current = true;
    try {
      if (next === 'local') {
        const ok = await confirmAction(
          t('settings.confirm.localOnlyTitle'),
          t('settings.confirm.localOnlyBody')
        );
        if (!ok) return;
      }
      const previous = storageMode;
      await setStorageModePref(next);
      await onStorageModeChanged(user.id, next, previous);
    } finally {
      switchingRef.current = false;
    }
  }

  const optionCopy: Record<StorageMode, { title: string; subtitle: string }> = {
    local: {
      title: t('storage.local.title'),
      subtitle: t('storage.local.subtitle'),
    },
    cloud: {
      title: t('storage.cloud.title'),
      subtitle: t('storage.cloud.subtitle'),
    },
    both: {
      title: t('storage.both.title'),
      subtitle: t('storage.both.subtitle'),
    },
  };

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('storage.title')}
        subtitle={t('storage.subtitle')}
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={{ padding: 16 }}>
          <Text style={{ color: colors.textMuted, fontSize: 13, lineHeight: 19 }}>
            {isGuest ? t('storage.guestHint') : t('storage.body')}
          </Text>
          <Text
            style={{
              color: colors.textMuted,
              fontSize: 12,
              lineHeight: 18,
              marginTop: 10,
            }}>
            {t('storage.deviceBackupNote')}
          </Text>

          <View style={{ gap: 10, marginTop: 14 }}>
            {STORAGE_MODE_OPTIONS.map((opt) => {
              const selected = (isGuest ? 'local' : storageMode) === opt.key;
              const locked = isGuest && opt.key !== 'local';
              const copy = optionCopy[opt.key];
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => void onStorageChoice(opt.key)}
                  style={[
                    styles.storageOption,
                    {
                      borderColor: selected ? colors.primary : colors.border,
                      backgroundColor: selected ? colors.primarySoft : colors.backgroundAlt,
                      opacity: locked ? 0.55 : 1,
                    },
                  ]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{ color: colors.text, fontWeight: '800', flex: 1 }}>
                      {copy.title}
                    </Text>
                    {opt.recommended && !isGuest ? (
                      <Text style={{ color: colors.primary, fontWeight: '800', fontSize: 11 }}>
                        {t('common.recommended')}
                      </Text>
                    ) : null}
                    {selected ? (
                      <FontAwesome name="check" size={14} color={colors.primary} />
                    ) : null}
                  </View>
                  <Text
                    style={{ color: colors.textMuted, marginTop: 4, fontSize: 13, lineHeight: 18 }}>
                    {copy.subtitle}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {!isGuest ? (
            <Pressable
              onPress={() =>
                user && storageMode !== 'local' && void requestSync(user.id, { force: true })
              }
              style={{ marginTop: 14 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>
                {storageMode === 'local'
                  ? t('settings.cloudOff')
                  : syncingNow
                    ? t('settings.backingUp')
                    : pendingSync > 0
                      ? t('settings.pendingBackup', undefined, { n: pendingSync })
                      : online === false
                        ? t('settings.offlineSaved')
                        : t('settings.allCaughtUp')}
              </Text>
            </Pressable>
          ) : (
            <PrimaryButton
              label={t('settings.createAccount')}
              onPress={() => router.push('/(auth)/signup')}
              gradient
              style={{ marginTop: 16 }}
            />
          )}
        </Card>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  storageOption: {
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
  },
});
