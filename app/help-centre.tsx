import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/AppText';
import { ScreenHero } from '@/components/ScreenHero';
import { Card } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { SUPPORT_EMAIL, SUPPORT_SUBJECT } from '@/constants/Support';
import { languageWantsRtl, useLanguage } from '@/lib/i18n';
import { showMessage } from '@/lib/uiFeedback';

const FAQS: { q: string; a: string }[] = [
  {
    q: 'How does transaction capture work?',
    a: 'On Android, Wallex can read bank and wallet notifications from apps you link. It parses the amount, direction, sender/receiver, and category on your phone, then queues a balance check or auto-saves when confident.',
  },
  {
    q: 'Is my financial data private?',
    a: 'Guest data stays strictly on your phone. Signed-in accounts sync encrypted over HTTPS to your private Wallex cloud backup by default, and you can switch to phone-only storage at any time in Settings → Storage. We never sell your data.',
  },
  {
    q: 'How do I delete my account or erase my data?',
    a: 'Open Settings → Erase data to wipe this phone, your cloud backup, or both, or open Settings → Profile → Delete account to permanently remove your login and all stored data.',
  },
  {
    q: 'Why does capture need Android notification access?',
    a: 'Android only shares posted notifications with apps you explicitly allow. Capture stays off until you enable it, and only inspects notifications from the bank apps you link.',
  },
  {
    q: 'Will my data come back if I reinstall Wallex?',
    a: 'If you sign in and use This phone + cloud (or Cloud), your accounts, transactions, loans, goals, and subscriptions restore automatically on any phone. Phone-only data relies on your phone’s Google Backup.',
  },
  {
    q: 'Will capture work on Samsung, Xiaomi, Vivo, Realme, and Infinix?',
    a: 'Yes. Many Android brands restrict background services aggressively — open Transaction capture, follow the guidance for your phone, and allow Unrestricted battery / Autostart. Missed alerts are buffered safely and processed when you reopen Wallex.',
  },
  {
    q: 'What are categories, capture keywords, and blocked keywords?',
    a: 'Categories / Keywords lets you customize spending categories and the words that map bank alerts to them. Blocked keywords filter out OTPs, promotions, and non-transaction alerts.',
  },
  {
    q: 'What happens if a bank alert arrives for a bank I haven’t added yet?',
    a: 'Wallex notifies you to add that bank account — tapping the notification takes you straight to Add account with that bank pre-selected, and the alert stays waiting in Balance checks.',
  },
];

export default function HelpCentreScreen() {
  const colors = Colors[useColorScheme()];
  const insets = useSafeAreaInsets();
  const { t, code } = useLanguage();
  const rtl = languageWantsRtl(code);
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  async function openEmail() {
    const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(SUPPORT_SUBJECT)}`;
    try {
      await Linking.openURL(mailto);
    } catch {
      showMessage('Email support', `Reach us at ${SUPPORT_EMAIL}`);
    }
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 28 }}>
      <ScreenHero
        title={t('help.title', 'Help centre')}
        subtitle="Contact support or browse FAQs"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={[styles.card, { paddingVertical: 4 }]}>
          <Pressable
            onPress={() => void openEmail()}
            accessibilityRole="button"
            accessibilityLabel={`Email support at ${SUPPORT_EMAIL}`}
            style={styles.linkRow}>
            <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
              <FontAwesome name="envelope" size={14} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={{ color: colors.text, fontWeight: '700' }}>
                {t('help.email', 'Email support')}
              </AppText>
              <AppText style={{ color: colors.textMuted, marginTop: 2, fontSize: 13 }}>
                {SUPPORT_EMAIL}
              </AppText>
            </View>
            <FontAwesome
              name={rtl ? 'chevron-left' : 'chevron-right'}
              size={12}
              color={colors.primary}
            />
          </Pressable>
        </Card>

        <AppText style={[styles.section, { color: colors.text }]}>{t('help.faq', 'FAQs')}</AppText>
        <Card style={[styles.card, { paddingVertical: 4 }]}>
          {FAQS.map((item, index) => {
            const open = openIndex === index;
            return (
              <View
                key={item.q}
                style={
                  index < FAQS.length - 1
                    ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }
                    : undefined
                }>
                <Pressable
                  onPress={() => setOpenIndex(open ? null : index)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  style={styles.faqHeader}>
                  <AppText style={{ color: colors.text, fontWeight: '700', flex: 1, paddingEnd: 12 }}>
                    {item.q}
                  </AppText>
                  <FontAwesome
                    name={open ? 'chevron-up' : 'chevron-down'}
                    size={12}
                    color={colors.textMuted}
                  />
                </Pressable>
                {open ? (
                  <AppText style={{ color: colors.textMuted, lineHeight: 20, paddingBottom: 14 }}>
                    {item.a}
                  </AppText>
                ) : null}
              </View>
            );
          })}
        </Card>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: { padding: 20, marginTop: -8 },
  card: { borderRadius: 18 },
  section: { marginTop: 22, marginBottom: 10, fontSize: 16, fontWeight: '800' },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  icon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faqHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
  },
});
