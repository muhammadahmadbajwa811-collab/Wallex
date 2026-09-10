import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import { CAPTURE_BANKS } from '@/constants/bankPackages';
import Colors from '@/constants/Colors';
import { useLanguage } from '@/lib/i18n';
import {
  getCaptureDeviceHints,
  isCaptureNativeAvailable,
  isNotificationAccessEnabled,
  openAutostartSettings,
  openBatteryOptimizationSettings,
  openNotificationAccessSettings,
} from '@/lib/transactionCapture';
import {
  getCapturePrefs,
  setCapturePrefs,
  type CaptureMode,
  type CapturePrefs,
} from '@/lib/transactionCapture/prefs';
import { showMessage } from '@/lib/uiFeedback';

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

export default function TransactionCaptureScreen() {
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const [prefs, setPrefs] = useState<CapturePrefs | null>(null);
  const [accessOn, setAccessOn] = useState(false);
  const [nativeOk, setNativeOk] = useState(false);
  const [oemFamily, setOemFamily] = useState<string>('other');
  const [oemLabel, setOemLabel] = useState('');

  const refresh = useCallback(async () => {
    setPrefs(await getCapturePrefs());
    setAccessOn(await isNotificationAccessEnabled());
    setNativeOk(await isCaptureNativeAvailable());
    const hints = await getCaptureDeviceHints();
    if (hints) {
      setOemFamily(hints.family || 'other');
      setOemLabel([hints.brand || hints.manufacturer, hints.model].filter(Boolean).join(' '));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  async function patchPrefs(next: Partial<CapturePrefs>) {
    const merged = await setCapturePrefs(next);
    setPrefs(merged);
  }

  async function onOpenAccess() {
    try {
      await openNotificationAccessSettings();
    } catch (err) {
      showMessage(
        'Development build required',
        err instanceof Error ? err.message : 'Use an Android development build (not Expo Go).'
      );
    }
  }

  async function onOpenBattery() {
    try {
      await openBatteryOptimizationSettings();
    } catch (err) {
      showMessage('Could not open', err instanceof Error ? err.message : 'Try again.');
    }
  }

  async function onOpenAutostart() {
    try {
      await openAutostartSettings();
    } catch (err) {
      showMessage('Could not open', err instanceof Error ? err.message : 'Try again.');
    }
  }

  function isBankLinked(bankId: string) {
    if (!prefs) return true;
    if (prefs.linkedBankIds.length === 0) return true;
    return prefs.linkedBankIds.includes(bankId);
  }

  async function toggleBank(bankId: string) {
    if (!prefs) return;
    const allIds = CAPTURE_BANKS.map((b) => b.id);
    let next: string[];
    if (prefs.linkedBankIds.length === 0) {
      next = allIds.filter((id) => id !== bankId);
    } else if (prefs.linkedBankIds.includes(bankId)) {
      next = prefs.linkedBankIds.filter((id) => id !== bankId);
    } else {
      next = [...prefs.linkedBankIds, bankId];
    }
    if (next.length === allIds.length) next = [];
    await patchPrefs({ linkedBankIds: next });
  }

  const modes: { key: CaptureMode; label: string }[] = [
    { key: 'review', label: t('capture.modeReview', 'Always review (balance check)') },
    { key: 'auto', label: t('capture.modeAuto', 'Auto-save when confident') },
  ];

  const oemTip = t(
    oemTipKey(oemFamily),
    'Allow unrestricted battery and autostart for Expense Tracker so bank alerts are not missed.'
  );

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('capture.title', 'Transaction capture')}
        subtitle="Turn bank alerts into expenses"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={styles.card}>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, { backgroundColor: accessOn ? colors.success : colors.danger }]} />
            <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }}>
              {accessOn
                ? t('capture.accessOn', 'Notification access on')
                : t('capture.accessOff', 'Notification access off')}
            </Text>
          </View>
          <PrimaryButton
            label={t('capture.openSettings', 'Open Android settings')}
            onPress={() => void onOpenAccess()}
            gradient
          />
        </Card>

        <Card style={[styles.card, { marginTop: 12 }]}>
          <View style={styles.switchRow}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: colors.text, fontWeight: '700' }}>Enable capture</Text>
              <Text style={{ color: colors.textMuted, marginTop: 4, fontSize: 13, lineHeight: 18 }}>
                Reads bank alerts only when access is granted and capture is on.
              </Text>
            </View>
            <Switch
              value={Boolean(prefs?.enabled)}
              onValueChange={(v) => void patchPrefs({ enabled: v })}
              trackColor={{ true: colors.primary }}
            />
          </View>
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>Mode</Text>
        <Card style={styles.card}>
          <View style={styles.chipCol}>
            {modes.map((m) => {
              const selected = prefs?.mode === m.key;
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
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>
          {t('capture.linkedApps', 'Linked apps')}
        </Text>
        <Text style={{ color: colors.textMuted, marginBottom: 10, fontSize: 13, lineHeight: 18 }}>
          Empty selection means all known banks. Uncheck apps you do not want to listen to.
        </Text>
        <Card style={[styles.card, { paddingVertical: 4 }]}>
          {CAPTURE_BANKS.map((bank, index) => {
            const linked = isBankLinked(bank.id);
            return (
              <Pressable
                key={bank.id}
                onPress={() => void toggleBank(bank.id)}
                style={[
                  styles.bankRow,
                  index < CAPTURE_BANKS.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                ]}>
                <Text style={{ color: colors.text, fontWeight: '600', flex: 1 }}>{bank.label}</Text>
                <FontAwesome
                  name={linked ? 'check-circle' : 'circle-o'}
                  size={18}
                  color={linked ? colors.primary : colors.textMuted}
                />
              </Pressable>
            );
          })}
        </Card>

        <Text style={[styles.section, { color: colors.text }]}>
          {t('capture.backgroundTitle', 'Let Expense Tracker run in the background')}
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
              {t('capture.oemDetected', 'Detected')}: {oemLabel}
            </Text>
          ) : null}
          <Text style={{ color: colors.textMuted, lineHeight: 20, marginBottom: 14 }}>{oemTip}</Text>
          <PrimaryButton
            label={t('capture.battery', 'Battery settings')}
            onPress={() => void onOpenBattery()}
          />
          <View style={{ height: 10 }} />
          <PrimaryButton
            label={t('capture.autostart', 'Autostart settings')}
            onPress={() => void onOpenAutostart()}
            variant="ghost"
          />
        </Card>

        <Text style={{ color: colors.textMuted, marginTop: 16, fontSize: 13, lineHeight: 19 }}>
          {Platform.OS !== 'android' || !nativeOk
            ? 'Requires an Android development build (not Expo Go or web).'
            : 'Listening works in this development build when notification access is on.'}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  card: { borderRadius: 18 },
  section: { marginTop: 22, marginBottom: 10, fontSize: 16, fontWeight: '800' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  statusDot: { width: 10, height: 10, borderRadius: 5 },
  switchRow: { flexDirection: 'row', alignItems: 'center' },
  chipCol: { gap: 10 },
  modeChip: {
    borderWidth: 1.5,
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  bankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
  },
});
