// Polyfills the `window.storage` API that Perimeter.jsx was originally built
// against (Claude's artifact sandbox key-value store) using real browser
// localStorage, so no game logic needs to change for the packaged app.
//
// Original sandbox API shape (see Claude artifact docs):
//   get(key, shared?)    -> {key, value, shared} | null
//   set(key, value, shared?) -> {key, value, shared} | null
//   delete(key, shared?) -> {key, deleted, shared} | null
//   list(prefix?, shared?) -> {keys, prefix?, shared} | null
//
// Perimeter only ever calls get/set on a single key ("career-progress"),
// unshared, so this polyfill is intentionally minimal but keeps the full
// shape in case future work uses more of the surface.

const PREFIX = "perimeter:";

function readAll() {
  return true; // localStorage is always "available" once loaded
}

const storagePolyfill = {
  async get(key, _shared = false) {
    readAll();
    const raw = localStorage.getItem(PREFIX + key);
    if (raw === null) throw new Error(`Key not found: ${key}`);
    return { key, value: raw, shared: false };
  },

  async set(key, value, _shared = false) {
    readAll();
    localStorage.setItem(PREFIX + key, value);
    return { key, value, shared: false };
  },

  async delete(key, _shared = false) {
    readAll();
    const existed = localStorage.getItem(PREFIX + key) !== null;
    localStorage.removeItem(PREFIX + key);
    return { key, deleted: existed, shared: false };
  },

  async list(prefix = "", _shared = false) {
    readAll();
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(PREFIX + prefix)) keys.push(k.slice(PREFIX.length));
    }
    return { keys, prefix, shared: false };
  },
};

export function installStoragePolyfill() {
  if (typeof window !== "undefined" && !window.storage) {
    window.storage = storagePolyfill;
  }
}
