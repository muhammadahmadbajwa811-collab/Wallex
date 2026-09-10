type ConfirmOptions = {
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm button as a destructive action. */
  destructive?: boolean;
};

type ConfirmRequest = {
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
    blob.includes('undo')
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

export function resolveConfirm(ok: boolean) {
  const current = queue.shift();
  if (!current) return;
  current.resolve(ok);
  notify();
}

export function subscribeConfirm(listener: Listener) {
  listeners.add(listener);
  listener(queue[0] ?? null);
  return () => {
    listeners.delete(listener);
  };
}
