import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { ScreenHero } from '@/components/ScreenHero';
import { Card } from '@/components/ui';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { APP_LANGUAGES, useLanguage } from '@/lib/i18n';
import { useFocusedStatusBar } from '@/lib/statusBar';
import { showMessage } from '@/lib/uiFeedback';

export default function LanguageScreen() {
  useFocusedStatusBar('light');
  const colors = Colors[useColorScheme()];
  const { code, setLanguage, t } = useLanguage();
  const [selected, setSelected] = useState(code);

  useEffect(() => {
    setSelected(code);
  }, [code]);

  async function onSelect(next: string) {
    if (next === selected) return;
    const prev = APP_LANGUAGES.find((l) => l.code === selected);
    const lang = await setLanguage(next);
    setSelected(lang.code);
    const directionFlip = Boolean(prev?.rtl) !== Boolean(lang.rtl);
    showMessage(
      t('language.updated'),
      directionFlip
        ? `Switched to ${lang.nativeLabel}. Restart Wallex if any layout alignment needs refreshing.`
        : t('language.updatedBody', undefined, { name: lang.nativeLabel })
    );
  }

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]}>
      <ScreenHero
        title={t('settings.language')}
        subtitle={t('language.subtitle')}
        compact
        showBack
      />

      <View style={styles.inner}>
        <Card style={[styles.card, { paddingVertical: 4 }]}>
          {APP_LANGUAGES.map((lang, index) => {
            const isSelected = selected === lang.code;
            return (
              <Pressable
                key={lang.code}
                onPress={() => void onSelect(lang.code)}
                style={[
                  styles.row,
                  index < APP_LANGUAGES.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.border,
                  },
                ]}>
                <View style={{ flex: 1 }}>
                  <AppText
                    style={{
                      color: colors.text,
                      fontWeight: '700',
                      fontSize: 15,
                      letterSpacing: -0.1,
                    }}>
                    {lang.label}
                  </AppText>
                  <AppText
                    style={{
                      color: colors.textMuted,
                      marginTop: 2,
                      fontSize: 13,
                      fontWeight: '500',
                    }}>
                    {lang.nativeLabel}
                  </AppText>
                </View>
                {isSelected ? (
                  <FontAwesome name="check" size={16} color={colors.primary} />
                ) : null}
              </Pressable>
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
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
  },
});
