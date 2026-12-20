export { default } from './src';
export type {
  CaptureSourceChannel,
  DeviceHints,
  ListenerHealth,
  NativePostedNotification,
} from './src';

import api from './src';

export type BankCaptureNative = typeof api;

export function getBankCaptureModule(): BankCaptureNative | null {
  try {
    if (!api?.isAvailable?.()) return null;
    return api;
  } catch {
    return null;
  }
}
