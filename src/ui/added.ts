// What was added a moment ago: the home page says so, and what is being done with it. Forgotten when the app is closed.
import { useSyncExternalStore } from 'react';

let ids: number[] = [];
const listeners = new Set<() => void>();
const set = (next: number[]) => {
  ids = next;
  listeners.forEach((f) => f());
};
export const noteAdded = (added: number[]) => set([...added]);
export const forgetAdded = () => set([]);
export const useAdded = () => useSyncExternalStore((f) => (listeners.add(f), () => void listeners.delete(f)), () => ids);
