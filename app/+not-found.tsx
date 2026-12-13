import { Link, Stack, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { useAuth } from '@/lib/auth';

export default function NotFoundScreen() {
  const colors = Colors[useColorScheme()];
  const { session, isGuest, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    const t = setTimeout(() => {
      if (session || isGuest) {
        router.replace('/(tabs)');
      } else {
        router.replace('/(auth)/login');
      }
    }, 150);
    return () => clearTimeout(t);
  }, [session, isGuest, loading, router]);

  return (
    <>
      <Stack.Screen options={{ title: 'Not found' }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Text style={[styles.title, { color: colors.text }]}>Taking you to the right screen…</Text>
        <Link href={session || isGuest ? '/(tabs)' : '/(auth)/login'} style={styles.link}>
          <Text style={[styles.linkText, { color: colors.primary }]}>Continue</Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  link: {
    marginTop: 15,
    paddingVertical: 15,
  },
  linkText: {
    fontSize: 14,
    fontWeight: '600',
  },
});
