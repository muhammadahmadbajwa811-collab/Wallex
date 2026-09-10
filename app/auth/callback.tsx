import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { Stack, useRouter } from 'expo-router';
import { Platform } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { completeAuthFromUrl, useAuth } from '@/lib/auth';

/**
 * Native Google OAuth returns to expensetracker://auth/callback.
 * Without this screen Expo Router shows "This screen doesn't exist"
 * even though the session was created successfully.
 */
export default function AuthCallbackScreen() {
  const colors = Colors[useColorScheme()];
  const router = useRouter();
  const { session, loading } = useAuth();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function finish() {
      try {
        let url: string | null = null;
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          url = window.location.href;
        } else {
          url = await Linking.getInitialURL();
        }
        await completeAuthFromUrl(url);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Could not finish sign-in.');
        }
      }
    }

    void finish();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (loading) return;
    // Once auth state settles, leave this bridge screen.
    const t = setTimeout(() => {
      if (session) {
        router.replace('/(tabs)');
      } else if (error) {
        router.replace('/(auth)/login');
      } else {
        // Session may still be hydrating from the provider — give AuthGate a real route.
        router.replace('/(tabs)');
      }
    }, session ? 50 : 400);
    return () => clearTimeout(t);
  }, [session, loading, error, router]);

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
