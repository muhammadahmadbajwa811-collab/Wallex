import AsyncStorage from '@react-native-async-storage/async-storage';

function storageKey(userId: string) {
  return `welcome_seen:${userId}`;
}

export async function markWelcomeSeen(userId: string) {
  await AsyncStorage.setItem(storageKey(userId), '1').catch(() => undefined);
}

export async function isWelcomeSeen(userId: string): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(storageKey(userId))) === '1';
  } catch {
    return false;
  }
}
