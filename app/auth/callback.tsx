import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import { Stack, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { completeAuthFromUrl, PASSWORD_RECOVERY_KEY, useAuth } from '@/lib/auth';

/**
 * Handles native/web OAuth & password-recovery return URLs (wallex://auth/callback).
 */
export default function AuthCallbackScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { session, loading } = useAuth();
  const [doneUrlCheck, setDoneUrlCheck] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function finish() {
      try {
        const url =
          Platform.OS === 'web' && typeof window !== 'undefined'
            ? window.location.href
            : await Linking.getInitialURL();
        await completeAuthFromUrl(url);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not finish sign-in.');
        }
      } finally {
        if (!cancelled) setDoneUrlCheck(true);
      }
    }

    void finish();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (loading || !doneUrlCheck) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void (async () => {
        if (cancelled) return;
        const recovery = await AsyncStorage.getItem(PASSWORD_RECOVERY_KEY).catch(() => null);
        if (cancelled) return;
        if (recovery === '1' && session) {
          router.replace('/change-password?recovery=1');
          return;
        }
        if (session) {
          router.replace('/(tabs)');
        } else {
          router.replace('/(auth)/login');
        }
      })();
    }, session ? 50 : 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [session, loading, doneUrlCheck, error, router]);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.wrap, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={[styles.label, { color: colors.textMuted }]}>
          {error ? error : 'Finishing sign-in…'}
        </Text>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 24,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
});
