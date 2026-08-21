import { useRouter } from 'expo-router';
import { View } from 'react-native';

import { EmptyState } from '@/components/ui';

export function GuestLocked({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  const router = useRouter();
  return (
    <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 16 }}>
      <EmptyState
        title={title}
        body={`${body} Guest mode is a separate sandbox on this phone — it never shows your real account.`}
        icon="lock"
        actionLabel="Create account"
        onAction={() => router.push('/(auth)/signup')}
      />
    </View>
  );
}
