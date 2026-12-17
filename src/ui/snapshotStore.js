/**
 * KZZI M HUB Web — Automatic Rolling Configuration Snapshot Store (IndexedDB)
 *
 * Keeps the most recent local configuration snapshots so users can recover
 * keymaps, lighting, settings, and macros even if browser localStorage is cleared
 * or an accidental batch edit overwrites custom keys.
 */

const DB_NAME = "kzzi_mhub_snapshots_v1";
const DB_VERSION = 1;
const STORE_NAME = "snapshots";
const MAX_SNAPSHOTS = 12;

function hasIndexedDb() {
  return typeof indexedDB !== "undefined" && indexedDB !== null;
}

function openDb() {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
          store.createIndex("createdAt", "createdAt", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function hashString(str) {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export class SnapshotStore {
  constructor({ maxSnapshots = MAX_SNAPSHOTS } = {}) {
    this.maxSnapshots = maxSnapshots;
    this._lastHash = null;
    this._dbPromise = null;
  }

  _db() {
    if (!this._dbPromise) this._dbPromise = openDb();
    return this._dbPromise;
  }

  async saveSnapshot({ reason = "auto", pid = "0108", summary = "", payload }) {
    if (!payload) return null;
    const serialized = JSON.stringify(payload);
    const hash = hashString(serialized);
    if (reason === "auto" && hash === this._lastHash) return null;

    const db = await this._db();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const record = {
          createdAt: Date.now(),
          reason,
          pid,
          summary,
          hash,
          payload: JSON.parse(serialized),
        };
        const addReq = store.add(record);
        let insertedId = null;
        addReq.onsuccess = () => {
          insertedId = addReq.result;
          this._lastHash = hash;
        };

        // Prune oldest beyond maxSnapshots
        const keysReq = store.getAllKeys();
        keysReq.onsuccess = () => {
          const keys = keysReq.result || [];
          if (keys.length > this.maxSnapshots) {
            const toDelete = keys.slice(0, keys.length - this.maxSnapshots);
            for (const key of toDelete) store.delete(key);
          }
        };

        tx.oncomplete = () => resolve(insertedId != null ? { ...record, id: insertedId } : null);
        tx.onerror = () => resolve(null);
        tx.onabort = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async listSnapshots() {
    const db = await this._db();
    if (!db) return [];
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const rows = (req.result || [])
            .sort((a, b) => b.createdAt - a.createdAt)
            .map(({ id, createdAt, reason, pid, summary }) => ({ id, createdAt, reason, pid, summary }));
          resolve(rows);
        };
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  }

  async getSnapshot(id) {
    const db = await this._db();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(Number(id));
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
}
