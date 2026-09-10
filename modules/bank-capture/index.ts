export { default } from './src';
export type { DeviceHints, NativePostedNotification } from './src';

import api from './src';
import type { DeviceHints as Hints, NativePostedNotification as NativeEvent } from './src';

type Subscription = { remove: () => void };

type BankCaptureNative = {
  isNotificationAccessEnabled: () => Promise<boolean>;
  openNotificationListenerSettings: () => Promise<void>;
  openBatterySettings: () => Promise<void>;
  openAutostartSettings: () => Promise<void>;
  getDeviceHints?: () => Promise<Hints | null>;
  drainPendingNotifications?: () => Promise<NativeEvent[]>;
  addListener: (
    event: 'onBankNotification',
    listener: (event: NativeEvent) => void
  ) => Subscription;
};

export function getBankCaptureModule(): BankCaptureNative | null {
  try {
    if (!api?.addListener) return null;
    return api;
  } catch {
    return null;
  }
}
