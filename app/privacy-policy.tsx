import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScreenHero } from '@/components/ScreenHero';
import { Card } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useLanguage } from '@/lib/i18n';

const SECTIONS: { heading: string; body: string }[] = [
  {
    heading: 'Local ledger',
    body: 'Expense Tracker stores your accounts, transactions, budgets, and preferences on this device by default. You can use the app fully offline.',
  },
  {
    heading: 'Phone reinstall (Google Backup)',
    body: 'On Android, when Backup by Google One is enabled on your phone, the system may back up this app’s local data to your Google account and restore it after you uninstall and install again. That is separate from Expense Tracker cloud backup and does not send your ledger to our servers.',
  },
  {
    heading: 'Optional cloud backup',
    body: 'If you create an account and turn on cloud backup, selected data may sync to our servers so you can restore it on another device. You can switch back to phone-only storage at any time.',
  },
  {
    heading: 'Notification access',
    body: 'Transaction capture needs Android notification access. When enabled, the app reads bank and wallet alerts from apps you link — only to suggest or save transactions. Capture stays off until you turn it on.',
  },
  {
    heading: 'Blocked keywords',
    body: 'Built-in and custom blocked keywords help ignore OTPs, promotions, and security messages so they are not treated as spending.',
  },
  {
    heading: 'Erase data',
    body: 'You can erase data on this phone, in the cloud, or both from Settings → Erase data. Erasure is permanent and cannot be undone.',
  },
  {
    heading: 'We do not sell your data',
    body: 'We do not sell your personal or financial information to third parties. Support contact details in Help centre may be placeholders until production launch.',
  },
];

export default function PrivacyPolicyScreen() {
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('privacy.title', 'Privacy policy')}
        subtitle="How Expense Tracker handles your information"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={styles.card}>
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
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  card: { borderRadius: 18 },
});
