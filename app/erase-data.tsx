import { useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card, PrimaryButton } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';
import { eraseUserData, type EraseScope } from '@/lib/eraseData';
import { useLanguage } from '@/lib/i18n';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { confirmAction, showMessage } from '@/lib/uiFeedback';

const OPTIONS: { scope: EraseScope; titleKey: string; fallback: string; body: string }[] = [
  {
    scope: 'phone',
    titleKey: 'erase.phone',
    fallback: 'This phone only',
    body: 'Deletes the local ledger, capture queue, and preferences on this device. Cloud data (if any) stays.',
  },
  {
    scope: 'cloud',
    titleKey: 'erase.cloud',
    fallback: 'Cloud only',
    body: 'Deletes backed-up rows for your account in the cloud. Data on this phone stays until you erase it separately.',
  },
  {
    scope: 'both',
    titleKey: 'erase.both',
    fallback: 'Phone + cloud',
    body: 'Wipes this phone, cloud backup, and your login. You will be signed out and cannot sign in with this account again.',
  },
];

export default function EraseDataScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const { user, isGuest, signOut } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState<EraseScope | null>(null);
  const busyRef = useRef(false);

  async function onErase(scope: EraseScope) {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const titles: Record<EraseScope, string> = {
        phone: 'Erase all data on this phone?',
        cloud: 'Erase cloud backup?',
        both: 'Erase phone and cloud data?',
      };
      const messages: Record<EraseScope, string> = {
        phone:
          'This permanently deletes expenses, accounts, and settings stored on this device. This cannot be undone.',
        cloud:
          'This permanently deletes your cloud backup for this account. Data on this phone is not removed.',
        both:
          'This permanently deletes everything on this phone, in the cloud, and your login. You cannot sign in with this email again. This cannot be undone.',
      };

      const ok = await confirmAction(titles[scope], messages[scope], {
        confirmLabel: 'Erase',
        destructive: true,
      });
      if (!ok) return;

      const ok2 = await confirmAction(
        'Are you absolutely sure?',
        scope === 'phone'
          ? 'Local data will be gone for good.'
          : scope === 'cloud'
            ? 'Cloud rows will be deleted for good.'
            : 'Phone and cloud will both be wiped. There is no recovery.',
        { confirmLabel: 'Erase forever', destructive: true }
      );
      if (!ok2) return;

      setBusy(scope);
      await eraseUserData({
        scope,
        userId: user?.id ?? null,
        isGuest,
        deleteAuthAccount: scope === 'both' && !isGuest,
      });

      const needsSignOut = (scope === 'cloud' || scope === 'both') && Boolean(user) && !isGuest;

      if (needsSignOut) {
        await signOut();
        showMessage(
          scope === 'both' ? 'Account erased' : 'Data erased',
          scope === 'both'
            ? 'Your login and all data were removed. You will need a new account to use the app again.'
            : 'Your cloud data was removed. You can still sign in with the same email.'
        );
        router.replace('/(auth)/login' as Href);
        return;
      }

      if (scope === 'phone' && isGuest) {
        await signOut();
        showMessage('Phone data erased', 'Guest data on this device was cleared.');
        router.replace('/(auth)/login' as Href);
        return;
      }

      showMessage(
        'Done',
        scope === 'phone' ? 'Local data on this phone was erased.' : 'Cloud backup was erased.'
      );
      if (scope === 'phone') {
        await signOut();
        router.replace('/(auth)/login' as Href);
      }
    } catch (err) {
      showMessage('Could not erase', err instanceof Error ? err.message : 'Try again.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('erase.title', 'Erase data')}
        subtitle="Permanent deletion — choose carefully"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Text style={{ color: colors.textMuted, lineHeight: 20, marginBottom: 12 }}>
          Erasing cannot be undone. Export a statement first if you might need a copy.
        </Text>

        {OPTIONS.map((opt) => {
          const cloudLocked = (opt.scope === 'cloud' || opt.scope === 'both') && (isGuest || !user);
          return (
            <Card key={opt.scope} style={styles.card}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }}>
                {t(opt.titleKey, opt.fallback)}
              </Text>
              <Text style={{ color: colors.textMuted, marginTop: 8, lineHeight: 20 }}>
                {cloudLocked ? 'Sign in with an account to erase cloud backup.' : opt.body}
              </Text>
              <PrimaryButton
                label={t(opt.titleKey, opt.fallback)}
                variant="danger"
                onPress={() => void onErase(opt.scope)}
                loading={busy === opt.scope}
                disabled={cloudLocked || busy != null}
              />
            </Card>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, paddingBottom: 40, marginTop: -8, gap: 12 },
  card: { borderRadius: 18 },
});
