// tests/helpers/env.js
// A minimal in-memory localStorage. Installed on globalThis *before* the store
// module is imported so its lazy `storage()` lookup finds it.

export function installFakeStorage() {
  const map = new Map();
  const api = {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
  globalThis.localStorage = api;
  return { api, map };
}

export function removeFakeStorage() {
  delete globalThis.localStorage;
}
