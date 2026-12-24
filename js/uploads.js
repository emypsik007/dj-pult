// Хранилище загруженных треков (IndexedDB).
// Файлы, добавленные кнопкой «Добавить» или перетаскиванием, сохраняются
// в браузере навсегда: после перезагрузки сайта они на месте, код править
// не нужно. Глобальный объект: DJUploads.

(function () {

const DB_NAME = 'dj-tracks';
const STORE = 'files';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: 'file' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function putAll(records) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        const store = tx.objectStore(STORE);
        for (const r of records) store.put(r);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      })
  );
}

function getAll() {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, 'readonly');
        const req = tx.objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      })
  );
}

window.DJUploads = {
  // Сохраняет File-объекты и возвращает записи треков для библиотеки.
  // ВАЖНО: сразу создаём blob-URL — иначе свежедобавленный трек не играет
  // до перезагрузки страницы (плеер получает имя файла вместо источника).
  async saveFiles(fileList) {
    const files = Array.from(fileList || []);
    const records = [];
    const tracks = [];
    for (const f of files) {
      if (!/\.(mp3|ogg|wav|m4a|flac)$/i.test(f.name)) continue;
      const meta = window.DJLibrary._trackFromFile(f);
      records.push({ file: meta.file, blob: f });
      const url = URL.createObjectURL(f);
      tracks.push({ ...meta, file: url, storedAs: meta.file, uploaded: true });
    }
    if (records.length > 0) await putAll(records);
    return tracks;
  },

  // Загружает все сохранённые треки и возвращает их для библиотеки.
  async loadAll() {
    const records = await getAll();
    return records.map((r) => {
      const base = r.file.replace(/\.(mp3|ogg|wav|m4a|flac)$/i, '');
      const clean = base.replace(/_/g, ' ').trim();
      const parts = clean.split(' - ');
      const artist = parts.length > 1 ? parts[0].trim() : '';
      const title = (parts.length > 1 ? parts.slice(1).join(' - ') : clean).trim();
      const url = URL.createObjectURL(r.blob);
      return {
        file: url, // плеер использует это как источник звука
        storedAs: r.file, // ключ в хранилище — для удаления
        title: title || r.file,
        artist,
        genre: '',
        bpm: '',
        chorusStart: '',
        uploaded: true,
      };
    });
  },

  // Удаляет файл из хранилища браузера по ключу (storedAs).
  async deleteBlob(storedAs) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(storedAs);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  // Возвращает blob файла по названию трека (для анализа припева).
  async getBlobByTitle(title) {
    const records = await getAll();
    const found = records.find((r) => {
      const base = r.file.replace(/\.(mp3|ogg|wav|m4a|flac)$/i, '');
      const clean = base.replace(/_/g, ' ').trim();
      const t = clean.includes(' - ') ? clean.slice(clean.indexOf(' - ') + 3).trim() : clean;
      return t === title;
    });
    return found ? found.blob : null;
  },
};

})();
