import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type CaptureSourceChannel = 'bank_app' | 'sms' | 'gmail';

export type NativePostedNotification = {
  spillId?: string;
  sbnKey?: string;
  notificationId?: number;
  tag?: string;
  packageName: string;
  sourceChannel?: CaptureSourceChannel;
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

export type ListenerHealth = DeviceHints & {
  accessGranted: boolean;
  serviceBound: boolean;
  pendingCount: number;
  lastEventAt: number;
  configEnabled?: boolean;
  allowedPackageCount?: number;
  captureSms?: boolean;
  captureGmail?: boolean;
  defaultSmsPackage?: string;
};

type Subscription = { remove: () => void };

type BankCaptureNativeModule = {
  isNotificationAccessEnabled: () => Promise<boolean>;
  openNotificationListenerSettings: () => Promise<void>;
  openBatterySettings: () => Promise<void>;
  openAutostartSettings: () => Promise<void>;
  getDeviceHints?: () => Promise<DeviceHints>;
  getListenerHealth?: () => Promise<ListenerHealth>;
  syncCaptureConfig?: (
    enabled: boolean,
    allowedPackages: string[],
    captureSms: boolean,
    captureGmail: boolean,
    smsPackages: string[],
    gmailPackages: string[]
  ) => Promise<boolean>;
  getInstalledPackages?: (candidates: string[]) => Promise<string[]>;
  peekPendingNotifications?: () => Promise<NativePostedNotification[]>;
  ackPendingNotifications?: (spillIds: string[]) => Promise<number>;
  clearPendingNotifications?: () => Promise<boolean>;
  scanActiveNotifications?: () => Promise<number>;
  requestRebindListener?: () => Promise<boolean>;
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
  isAvailable(): boolean {
    return Boolean(native);
  },
  async isNotificationAccessEnabled(): Promise<boolean> {
    if (!native) return false;
    return Boolean(await native.isNotificationAccessEnabled());
  },
  async openNotificationListenerSettings(): Promise<void> {
    if (!native) throw new Error(LINKING_ERROR);
    return native.openNotificationListenerSettings();
  },
  async openBatterySettings(): Promise<void> {
    if (!native) throw new Error(LINKING_ERROR);
    return native.openBatterySettings();
  },
  async openAutostartSettings(): Promise<void> {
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
  async getListenerHealth(): Promise<ListenerHealth | null> {
    if (!native?.getListenerHealth) return null;
    try {
      return await native.getListenerHealth();
    } catch {
      return null;
    }
  },
  async syncCaptureConfig(
    enabled: boolean,
    allowedPackages: string[],
    opts?: {
      captureSms?: boolean;
      captureGmail?: boolean;
      smsPackages?: string[];
      gmailPackages?: string[];
    }
  ): Promise<boolean> {
    if (!native?.syncCaptureConfig) return false;
    try {
      return Boolean(
        await native.syncCaptureConfig(
          enabled,
          allowedPackages,
          Boolean(opts?.captureSms),
          Boolean(opts?.captureGmail),
          opts?.smsPackages ?? [],
          opts?.gmailPackages ?? []
        )
      );
    } catch {
      return false;
    }
  },
  async getInstalledPackages(candidates: string[]): Promise<string[]> {
    if (!native?.getInstalledPackages || candidates.length === 0) return [];
    try {
      const list = await native.getInstalledPackages(candidates);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },
  async peekPendingNotifications(): Promise<NativePostedNotification[]> {
    if (!native?.peekPendingNotifications) return [];
    try {
      const rows = await native.peekPendingNotifications();
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  },
  async ackPendingNotifications(spillIds: string[]): Promise<number> {
    if (!native?.ackPendingNotifications || spillIds.length === 0) return 0;
    try {
      return Number(await native.ackPendingNotifications(spillIds)) || 0;
    } catch {
      return 0;
    }
  },
  async clearPendingNotifications(): Promise<boolean> {
    if (!native?.clearPendingNotifications) return false;
    try {
      return Boolean(await native.clearPendingNotifications());
    } catch {
      return false;
    }
  },
  async scanActiveNotifications(): Promise<number> {
    if (!native?.scanActiveNotifications) return 0;
    try {
      return Number(await native.scanActiveNotifications()) || 0;
    } catch {
      return 0;
    }
  },
  async requestRebindListener(): Promise<boolean> {
    if (!native?.requestRebindListener) return false;
    try {
      return Boolean(await native.requestRebindListener());
    } catch {
      return false;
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
