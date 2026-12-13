type ConfirmOptions = {
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm button as a destructive action. */
  destructive?: boolean;
};

export type ConfirmRequest = {
  id: number;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive: boolean;
  resolve: (ok: boolean) => void;
};

type Listener = (request: ConfirmRequest | null) => void;

const listeners = new Set<Listener>();
const queue: ConfirmRequest[] = [];
let nextId = 1;

function notify() {
  const current = queue[0] ?? null;
  listeners.forEach((fn) => {
    try {
      fn(current);
    } catch {
      // ignore subscriber errors
    }
  });
}

function looksDestructive(title: string, confirmLabel: string) {
  const blob = `${title} ${confirmLabel}`.toLowerCase();
  return (
    blob.includes('delete') ||
    blob.includes('erase') ||
    blob.includes('remove') ||
    blob.includes('void') ||
    blob.includes('write off') ||
    blob.includes('undo') ||
    blob.includes('clear') ||
    blob.includes('sign out') ||
    blob.includes('log out') ||
    blob.includes('حذف') ||
    blob.includes('مٹائیں') ||
    blob.includes('हटाएँ')
  );
}

export function requestConfirm(
  title: string,
  message: string,
  options?: ConfirmOptions
): Promise<boolean> {
  const confirmLabel = options?.confirmLabel ?? 'OK';
  const cancelLabel = options?.cancelLabel ?? 'Cancel';
  const destructive =
    options?.destructive ?? looksDestructive(title, confirmLabel);

  return new Promise((resolve) => {
    queue.push({
      id: nextId++,
      title,
      message,
      confirmLabel,
      cancelLabel,
      destructive,
      resolve,
    });
    notify();
  });
}

/** Resolve the active confirm dialog. Passing expectedId prevents double-taps resolving the next queued dialog. */
export function resolveConfirm(ok: boolean, expectedId?: number) {
  const head = queue[0];
  if (!head) return;
  if (expectedId != null && head.id !== expectedId) return;
  queue.shift();
  head.resolve(ok);
  notify();
}

/** Cancel and dismiss all queued dialogs (e.g., on sign-out / account deletion so dialogs never linger on Login). */
export function clearPendingConfirms() {
  while (queue.length > 0) {
    const req = queue.shift();
    try {
      req?.resolve(false);
    } catch {
      // ignore
    }
  }
  notify();
}

export function subscribeConfirm(listener: Listener) {
  listeners.add(listener);
  listener(queue[0] ?? null);
  return () => {
    listeners.delete(listener);
  };
}
