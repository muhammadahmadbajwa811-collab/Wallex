import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PopupOverlay } from '@/components/PopupOverlay';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { resolveAppTextStyle } from '@/constants/Typography';
import { resolveConfirm, subscribeConfirm } from '@/lib/confirmDialog';

type ActiveConfirm = {
  id: number;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
};

export function ConfirmDialogHost() {
  const colors = Colors[useColorScheme()];
  const [active, setActive] = useState<ActiveConfirm | null>(null);

  useEffect(() => subscribeConfirm(setActive), []);

  function onCancel() {
    resolveConfirm(false);
  }

  function onConfirm() {
    resolveConfirm(true);
  }

  return (
    <PopupOverlay
      visible={Boolean(active)}
      onClose={onCancel}
      sheetStyle={{ backgroundColor: colors.card }}>
      {active ? (
        <View style={styles.body}>
          <Text
            style={resolveAppTextStyle({
              fontSize: 18,
              fontWeight: '800',
              letterSpacing: -0.2,
              color: colors.text,
            })}>
            {active.title}
          </Text>
          <Text
            style={resolveAppTextStyle({
              marginTop: 10,
              fontSize: 14,
              lineHeight: 21,
              fontWeight: '500',
              color: colors.textMuted,
            })}>
            {active.message}
          </Text>

          <View style={styles.actions}>
            <Pressable
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel={active.cancelLabel}
              style={[
                styles.btn,
                styles.btnGhost,
                { borderColor: colors.border, backgroundColor: colors.backgroundAlt },
              ]}>
              <Text
                style={resolveAppTextStyle({
                  fontSize: 14,
                  fontWeight: '700',
                  textAlign: 'center',
                  color: colors.text,
                })}>
                {active.cancelLabel}
              </Text>
            </Pressable>

            {active.destructive ? (
              <Pressable
                onPress={onConfirm}
                accessibilityRole="button"
                accessibilityLabel={active.confirmLabel}
                style={[styles.btn, styles.btnDanger, { borderColor: colors.danger }]}>
                <Text
                  style={resolveAppTextStyle({
                    fontSize: 14,
                    fontWeight: '800',
                    textAlign: 'center',
                    color: colors.danger,
                  })}>
                  {active.confirmLabel}
                </Text>
              </Pressable>
            ) : (
              <Pressable
                onPress={onConfirm}
                accessibilityRole="button"
                accessibilityLabel={active.confirmLabel}
                style={styles.btn}>
                <LinearGradient
                  colors={[colors.gradientFrom, colors.gradientTo]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.btnGradient}>
                  <Text
                    style={resolveAppTextStyle({
                      color: '#fff',
                      fontSize: 14,
                      fontWeight: '800',
                      textAlign: 'center',
                    })}>
                    {active.confirmLabel}
                  </Text>
                </LinearGradient>
              </Pressable>
            )}
          </View>
        </View>
      ) : null}
    </PopupOverlay>
  );
}

const styles = StyleSheet.create({
  body: {
    paddingHorizontal: 8,
    paddingTop: 10,
    paddingBottom: 6,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },
  btn: {
    flex: 1,
    borderRadius: 14,
    overflow: 'hidden',
    minHeight: 48,
    justifyContent: 'center',
  },
  btnGhost: {
    borderWidth: 1.5,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  btnDanger: {
    borderWidth: 1.5,
    paddingHorizontal: 12,
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  btnGradient: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
});
