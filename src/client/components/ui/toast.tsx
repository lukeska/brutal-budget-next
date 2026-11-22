import { toast as sonner } from "sonner";

export { Toaster } from "./sonner";

type ToastAction = { label: string; onClick: () => void };
type ToastOptions = { action?: ToastAction; durationMs?: number };

/** Shows a short message, optionally with one action (e.g. Undo). Returns its id. */
export function toast(
  message: string,
  { action, durationMs = action ? 6000 : 4000 }: ToastOptions = {},
): string | number {
  return sonner(message, { duration: durationMs, action });
}

/** Closes one toast, or all of them when called without an id. */
export function dismissToast(id?: string | number): void {
  sonner.dismiss(id);
}
