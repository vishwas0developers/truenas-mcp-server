/**
 * Vitest setup. Specs save and restore the global dispatcher with undici 7's
 * get/setGlobalDispatcher; on Node 26 that would write Node's shim into the
 * slot fetch reads, so start them with both slots holding the real one.
 */

import { setGlobalDispatcher, type Dispatcher } from 'undici';

void globalThis.WebSocket;
const native = (globalThis as unknown as Record<symbol, Dispatcher | undefined>)[Symbol.for('undici.globalDispatcher.2')];
if (native !== undefined) setGlobalDispatcher(native);
