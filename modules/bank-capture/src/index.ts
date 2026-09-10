import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type NativePostedNotification = {
  packageName: string;
  title: string;
  text: string;
  postTime: number;
};

export type DeviceHints = {
  manufacturer: string;
  brand: string;
  model: string;
  family: string;
  sdkInt: number;
};

type Subscription = { remove: () => void };

type BankCaptureNativeModule = {
  isNotificationAccessEnabled: () => Promise<boolean>;
  openNotificationListenerSettings: () => Promise<void>;
  openBatterySettings: () => Promise<void>;
  openAutostartSettings: () => Promise<void>;
  getDeviceHints?: () => Promise<DeviceHints>;
  drainPendingNotifications?: () => Promise<NativePostedNotification[]>;
  addListener: (
    eventName: 'onBankNotification',
    listener: (event: NativePostedNotification) => void
  ) => Subscription;
};

const LINKING_ERROR =
  'BankCapture native module is missing. Use an Android development build (not Expo Go).';

function getNative(): BankCaptureNativeModule | null {
  if (Platform.OS !== 'android') return null;
  try {
    return requireNativeModule<BankCaptureNativeModule>('BankCapture');
  } catch {
    return null;
  }
}

const native = getNative();

const api = {
  async isNotificationAccessEnabled() {
    if (!native) return false;
    return native.isNotificationAccessEnabled();
  },
  async openNotificationListenerSettings() {
    if (!native) throw new Error(LINKING_ERROR);
    return native.openNotificationListenerSettings();
  },
  async openBatterySettings() {
    if (!native) throw new Error(LINKING_ERROR);
    return native.openBatterySettings();
  },
  async openAutostartSettings() {
    if (!native) throw new Error(LINKING_ERROR);
    return native.openAutostartSettings();
  },
  async getDeviceHints(): Promise<DeviceHints | null> {
    if (!native?.getDeviceHints) return null;
    try {
      return await native.getDeviceHints();
    } catch {
      return null;
    }
  },
  async drainPendingNotifications(): Promise<NativePostedNotification[]> {
    if (!native?.drainPendingNotifications) return [];
    try {
      const rows = await native.drainPendingNotifications();
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  },
  addListener(
    event: 'onBankNotification',
    listener: (event: NativePostedNotification) => void
  ): Subscription {
    if (!native?.addListener) {
      return { remove() {} };
    }
    return native.addListener(event, listener);
  },
};

export default api;
