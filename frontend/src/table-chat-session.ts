import type { TableMessage, TableScope } from "../../shared/table-chat";

/** Session-scoped buffer: no transcript in local storage, HTTP history or game frames. */
export function createTableSession(scope: TableScope) {
  let messages: TableMessage[] = [];
  const listeners = new Set<() => void>();
  return {
    scope,
    draft: "",
    readId: "",
    lastArrival: 0,
    cooldownUntil: 0,
    receive(message: TableMessage) {
      if (
        message.roomId !== scope.roomId ||
        message.lobbyGeneration !== scope.lobbyGeneration ||
        messages.some((m) => m.id === message.id)
      )
        return;
      messages = [...messages.slice(-49), message];
      this.lastArrival = Date.now();
      for (const notify of listeners) notify();
    },
    snapshot: () => messages,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
export type TableSession = ReturnType<typeof createTableSession>;
