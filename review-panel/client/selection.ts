import { useCallback, useSyncExternalStore } from "react";

// Ticked findings and their comments per review. Kept at module level, outside React state, so switching
// tabs or between the list and the diff view keeps them for as long as the plugin is loaded. Never persisted.
const selections = new Map<string, ReadonlySet<string>>();
const comments = new Map<string, Readonly<Record<string, string>>>();
const listeners = new Set<() => void>();
const EMPTY: ReadonlySet<string> = new Set();
const NO_COMMENTS: Readonly<Record<string, string>> = {};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify() {
  for (const listener of listeners) listener();
}

export function useSelection(key: string | null): [ReadonlySet<string>, (next: ReadonlySet<string>) => void] {
  const selected = useSyncExternalStore(subscribe, () => (key ? (selections.get(key) ?? EMPTY) : EMPTY));
  const setSelected = useCallback(
    (next: ReadonlySet<string>) => {
      if (!key) return;
      selections.set(key, next);
      notify();
    },
    [key],
  );
  return [selected, setSelected];
}

/** Comments keyed by finding id, sent with the finding to tell the agent how to fix it. */
export function useComments(key: string | null): Readonly<Record<string, string>> {
  return useSyncExternalStore(subscribe, () => (key ? (comments.get(key) ?? NO_COMMENTS) : NO_COMMENTS));
}

export function setComment(key: string, id: string, text: string) {
  comments.set(key, { ...comments.get(key), [id]: text });
  notify();
}

export function clearComments(key: string, ids: readonly string[]) {
  const next = { ...comments.get(key) };
  for (const id of ids) delete next[id];
  comments.set(key, next);
  notify();
}
