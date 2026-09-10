import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ScreenHero } from '@/components/ScreenHero';
import { Card } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useLanguage } from '@/lib/i18n';
import { showMessage } from '@/lib/uiFeedback';

const WHATSAPP = '+1-000-000-0000';
const EMAIL = 'support@example.com';

const FAQS: { q: string; a: string }[] = [
  {
    q: 'How does transaction capture work?',
    a: 'On an Android development build, Expense Tracker can read bank app notifications you allow. It parses amount and category, then either queues a balance check or auto-saves when confident.',
  },
  {
    q: 'Is my financial data private?',
    a: 'Your ledger stays on this phone by default. Cloud backup is optional. Notification access only reads bank alerts when capture is enabled — we do not sell your data.',
  },
  {
    q: 'How do I erase my data?',
    a: 'Open Erase data in Settings. You can wipe this phone, cloud backup, or both. This cannot be undone.',
  },
  {
    q: 'Why do I need notification access?',
    a: 'Android only shares posted notifications with apps you explicitly allow. Without access, capture cannot see bank alerts.',
  },
  {
    q: 'If I uninstall the app, will my data come back later?',
    a: 'Phone-only data is wiped from the app folder on uninstall, but Android can restore it from Google Backup when you reinstall (same Google account, Backup turned on). For a guaranteed restore on any phone, sign in and use This phone + cloud.',
  },
  {
    q: 'Will capture work on Samsung, Xiaomi, Vivo, Realme, Infinix?',
    a: 'Yes on Android development builds. Many brands sleep apps aggressively — open Transaction capture, follow the tip for your phone, and use Battery + Autostart. Alerts received while the app was asleep are saved and processed when you open it again.',
  },
  {
    q: 'What are categories, capture keywords, and blocked keywords?',
    a: 'Categories / Keywords lets you manage spending labels and the words that map bank alerts to them. Blocked keywords skip OTPs, promos, and other non-spend messages.',
  },
  {
    q: 'Do I need accounts set up first?',
    a: 'Yes. Confirming a captured alert creates a transaction on a wallet or bank account you already added in the app.',
  },
];

export default function HelpCentreScreen() {
  const colors = Colors[useColorScheme()];
  const { t } = useLanguage();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  async function openWhatsApp() {
    const url = `https://wa.me/${WHATSAPP.replace(/\D/g, '')}`;
    try {
      await Linking.openURL(url);
    } catch {
      showMessage('Could not open WhatsApp', `Placeholder number: ${WHATSAPP}`);
    }
  }

  async function openEmail() {
    try {
      await Linking.openURL(`mailto:${EMAIL}`);
    } catch {
      showMessage('Could not open email', EMAIL);
    }
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('help.title', 'Help centre')}
        subtitle="Contact us or browse FAQs"
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={[styles.card, { paddingVertical: 4 }]}>
          <Pressable onPress={() => void openWhatsApp()} style={styles.linkRow}>
            <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
              <FontAwesome name="whatsapp" size={16} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={{ color: colors.text, fontWeight: '700' }}>
                {t('help.whatsapp', 'WhatsApp')}
              </AppText>
              <AppText style={{ color: colors.textMuted, marginTop: 2, fontSize: 13 }}>{WHATSAPP}</AppText>
            </View>
            <AppText style={{ color: colors.primary }}>›</AppText>
          </Pressable>
          <Pressable onPress={() => void openEmail()} style={styles.linkRow}>
            <View style={[styles.icon, { backgroundColor: colors.primarySoft }]}>
              <FontAwesome name="envelope" size={14} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <AppText style={{ color: colors.text, fontWeight: '700' }}>
                {t('help.email', 'Email')}
              </AppText>
              <AppText style={{ color: colors.textMuted, marginTop: 2, fontSize: 13 }}>{EMAIL}</AppText>
            </View>
            <AppText style={{ color: colors.primary }}>›</AppText>
          </Pressable>
        </Card>

        <AppText style={{ color: colors.textMuted, marginTop: 10, fontSize: 12, lineHeight: 17 }}>
          Contact details are placeholders and will be replaced later.
        </AppText>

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
                  style={styles.faqHeader}>
                  <AppText style={{ color: colors.text, fontWeight: '700', flex: 1, paddingRight: 12 }}>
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
  inner: { padding: 20, paddingBottom: 40, marginTop: -8 },
  card: { borderRadius: 18 },
  section: { marginTop: 22, marginBottom: 10, fontSize: 16, fontWeight: '800' },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
  },
  icon: {
    width: 32,
    height: 32,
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
