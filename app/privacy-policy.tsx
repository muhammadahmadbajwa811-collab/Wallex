import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenHero } from '@/components/ScreenHero';
import { Card } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { SUPPORT_EMAIL } from '@/constants/Support';
import { useLanguage } from '@/lib/i18n';

const EFFECTIVE_DATE = 'Effective date: December 2026';

const SECTIONS: { heading: string; body: string }[] = [
  {
    heading: 'Overview & Data We Collect',
    body: 'Wallex helps you track personal accounts, transactions, loans, goals, and subscriptions. Depending on how you use the app, Wallex stores financial entries you create (amounts, categories, notes, optional receipts), profile details (name, email, optional phone, age, avatar), and app preferences.',
  },
  {
    heading: 'Guest Mode vs. Signed-In Cloud Sync',
    body: 'Guest mode stores all data strictly on your device and never uploads to our servers. When you create an account, Wallex defaults to “This phone + cloud” storage so your data stays available offline and backs up securely to your private cloud account. You can switch to “This phone” (local-only, no cloud uploads) at any time in Settings → Storage.',
  },
  {
    heading: 'Service Providers',
    body: 'Cloud sync, authentication, and optional receipt/avatar storage are powered by Supabase over encrypted HTTPS connections with row-level access controls scoped to your user ID. If you choose “Continue with Google”, Google Sign-In is used solely to authenticate your account.',
  },
  {
    heading: 'Android Notification Access (Optional)',
    body: 'Transaction capture is completely off by default. When you explicitly enable it and grant Android Notification Access, Wallex reads notifications only from bank and wallet apps you link, parses transaction details on-device, and ignores OTPs, security alerts, and promotional messages. Notification text is never sold or shared with advertisers.',
  },
  {
    heading: 'Security & Device Backup',
    body: 'Your App Lock PIN is stored as a salted cryptographic hash inside device secure storage (Android Keystore / iOS Keychain) and is excluded from cloud backups. On Android, system Google Backup may back up local app preferences if enabled in your device settings.',
  },
  {
    heading: 'Data & Account Deletion',
    body: 'You can permanently erase local phone data, cloud data, or both from Settings → Erase data, or permanently delete your login account and all associated cloud records and uploaded files from Settings → Profile → Delete account. Deletion is permanent and cannot be undone.',
  },
  {
    heading: 'No Sale of Personal Data & Contact',
    body: `Wallex does not sell your personal or financial information to third parties. For privacy questions or account deletion assistance, contact us at ${SUPPORT_EMAIL}.`,
  },
];

export default function PrivacyPolicyScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const { t } = useLanguage();

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 28 }}>
      <ScreenHero
        title={t('privacy.title', 'Privacy policy')}
        subtitle="How Wallex protects and handles your data"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={styles.card}>
          <Text style={{ color: colors.textMuted, fontSize: 12, fontWeight: '700', marginBottom: 14 }}>
            {EFFECTIVE_DATE}
          </Text>
          {SECTIONS.map((section, index) => (
            <View
              key={section.heading}
              style={index > 0 ? { marginTop: 18 } : undefined}>
              <Text style={{ color: colors.text, fontWeight: '800', fontSize: 15 }}>
                {section.heading}
              </Text>
              <Text style={{ color: colors.textMuted, marginTop: 6, lineHeight: 21 }}>
                {section.body}
              </Text>
            </View>
          ))}
        </Card>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, marginTop: -8 },
  card: { borderRadius: 18 },
});
