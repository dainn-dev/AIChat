// IndexedDB: `documents` (keyed by doc type) and `sessions` (keyed by id).

let dbPromise = null;

function open() {
    dbPromise ??= new Promise((resolve, reject) => {
        const req = indexedDB.open('myjavis', 1);
        req.onupgradeneeded = () => {
            req.result.createObjectStore('documents', { keyPath: 'docType' });
            req.result.createObjectStore('sessions', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => { dbPromise = null; reject(req.error); };
    });
    return dbPromise;
}

async function run(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const req = fn(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}

export const getAll = (store) => run(store, 'readonly', (s) => s.getAll());
export const get = (store, key) => run(store, 'readonly', (s) => s.get(key));
export const put = (store, value) => run(store, 'readwrite', (s) => s.put(value));
export const remove = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
