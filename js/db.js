// Almacenamiento local en el iPhone (IndexedDB). Nada sale del teléfono salvo hacia las APIs que tú configures.
const DB = (() => {
  const NAME = 'noticat';
  const VERSION = 1;
  let dbp;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio'); // key: noteId -> Blob
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { autoIncrement: true }); // respaldo durante la grabación
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      Promise.resolve(fn(s)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  return {
    async allNotes() {
      const db = await open();
      const notes = await reqP(db.transaction('notes').objectStore('notes').getAll());
      return notes.sort((a, b) => b.createdAt - a.createdAt);
    },
    async getNote(id) {
      const db = await open();
      return reqP(db.transaction('notes').objectStore('notes').get(id));
    },
    saveNote(note) { note.updatedAt = Date.now(); return tx('notes', 'readwrite', s => s.put(note)); },
    putNoteRaw(note) { return tx('notes', 'readwrite', s => s.put(note)); },
    async deleteNote(id) {
      await tx('notes', 'readwrite', s => s.delete(id));
      await tx('audio', 'readwrite', s => s.delete(id));
    },
    saveAudio(id, blob) { return tx('audio', 'readwrite', s => s.put(blob, id)); },
    async getAudio(id) {
      const db = await open();
      return reqP(db.transaction('audio').objectStore('audio').get(id));
    },
    addChunk(blob) { return tx('chunks', 'readwrite', s => s.add(blob)); },
    async getChunks() {
      const db = await open();
      return reqP(db.transaction('chunks').objectStore('chunks').getAll());
    },
    clearChunks() { return tx('chunks', 'readwrite', s => s.clear()); },
  };
})();

const Settings = {
  get() {
    try { return JSON.parse(localStorage.getItem('noticat.settings') || '{}'); } catch { return {}; }
  },
  set(patch) {
    const s = { ...Settings.get(), ...patch };
    localStorage.setItem('noticat.settings', JSON.stringify(s));
    return s;
  },
};

// Personas que Carlo ya ha identificado (para sugerir y deducir nombres en notas nuevas).
const People = {
  all() {
    const p = Settings.get().people || {};
    return Object.entries(p).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  },
  add(names) {
    const p = { ...(Settings.get().people || {}) };
    for (const n of names) { const k = String(n || '').trim(); if (k && !/^hablante [a-z]$/i.test(k)) p[k] = (p[k] || 0) + 1; }
    Settings.set({ people: p });
  },
  owner() { return Settings.get().ownerName || 'Carlo'; },
};
