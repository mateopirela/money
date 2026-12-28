import { loadConfig } from './config.mjs';
import { openStore } from './store.mjs';

/** Todo lo que un módulo necesita viaja aquí; las pruebas sustituyen cualquier pieza. */
export async function createContext(overrides = {}) {
  const config = overrides.config || loadConfig();
  return {
    config,
    store: overrides.store || (await openStore(config)),
    fetch: overrides.fetch || globalThis.fetch,
    now: overrides.now || (() => new Date()),
    log: overrides.log || ((event, data = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }))),
  };
}
