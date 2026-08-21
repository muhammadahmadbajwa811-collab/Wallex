type ToastPayload = {
  title: string;
  message?: string;
};

type Listener = (payload: ToastPayload) => void;

const listeners = new Set<Listener>();

export function emitToast(title: string, message?: string) {
  const payload = { title, message: message?.trim() || undefined };
  listeners.forEach((fn) => {
    try {
      fn(payload);
    } catch {
      // ignore subscriber errors
    }
  });
}

export function subscribeToast(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
