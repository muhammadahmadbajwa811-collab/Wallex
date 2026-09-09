import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { BouncePressable } from '@/components/Motion';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useAuth } from '@/lib/auth';

export function GoogleAuthButton({
  label = 'Continue with Google',
  onError,
}: {
  label?: string;
  onError?: (message: string) => void;
}) {
  const colors = Colors[useColorScheme()];
  const { signInWithGoogle, configured } = useAuth();
  const [loading, setLoading] = useState(false);

  async function onPress() {
    if (!configured || loading) return;
    setLoading(true);
    const result = await signInWithGoogle();
    setLoading(false);
    if (result.error) onError?.(result.error);
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.dividerRow}>
        <View style={[styles.line, { backgroundColor: colors.border }]} />
        <Text style={[styles.or, { color: colors.textMuted }]}>or</Text>
        <View style={[styles.line, { backgroundColor: colors.border }]} />
      </View>

      <BouncePressable
        onPress={onPress}
        disabled={!configured || loading}
        style={[
          styles.button,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
            opacity: !configured || loading ? 0.6 : 1,
          },
        ]}>
        {loading ? (
          <ActivityIndicator color={colors.primary} />
        ) : (
          <>
            <FontAwesome name="google" size={18} color="#EA4335" />
            <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
          </>
        )}
      </BouncePressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 20 },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 16,
  },
  line: { flex: 1, height: StyleSheet.hairlineWidth },
  or: { fontSize: 13, fontWeight: '600' },
  button: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  label: {
    fontSize: 16,
    fontWeight: '700',
  },
});
