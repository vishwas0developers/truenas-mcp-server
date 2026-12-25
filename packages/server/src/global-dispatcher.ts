/**
 * Reading and restoring the dispatcher Node's own fetch and WebSocket dial
 * through. On Node 26 they read undici 8's slot, and the one undici 7's
 * `getGlobalDispatcher` reads holds only a shim around it, which the checks
 * would refuse. `setGlobalDispatcher` writes both slots, so putting the shim
 * back alone would leave it where Node reads.
 */

import type { Dispatcher } from 'undici';

const NODE_SLOT = Symbol.for('undici.globalDispatcher.2');
const slots = globalThis as unknown as Record<symbol, Dispatcher | undefined>;

interface Globals {
  getGlobalDispatcher(): Dispatcher;
  setGlobalDispatcher(dispatcher: Dispatcher): void;
}

function nodeSlot(): Dispatcher | undefined {
  // Reading WebSocket loads Node's undici, which fills the slot.
  void globalThis.WebSocket;
  return slots[NODE_SLOT];
}

export function currentDispatcher(undici: Globals): Dispatcher {
  return nodeSlot() ?? undici.getGlobalDispatcher();
}

/** Makes `next` global, and answers a function that puts the previous ones back. */
export function replaceDispatcher(undici: Globals, next: Dispatcher): () => void {
  const native = nodeSlot();
  const previous = undici.getGlobalDispatcher();
  undici.setGlobalDispatcher(next);
  return () => {
    undici.setGlobalDispatcher(previous);
    if (native !== undefined) slots[NODE_SLOT] = native;
  };
}
