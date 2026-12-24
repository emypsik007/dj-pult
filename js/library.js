// Библиотека треков: список из manifest.js, поиск, фильтрация, импорт файлов.
// Глобальный объект: DJLibrary.
// Код обёрнут в (function(){...})(), чтобы переменные не конфликтовали.

(function () {

window.DJLibrary = {
  tracks: [],

  init(manifest, addToQueueCallback, loadDeckCallback) {
    this._onAddToQueue = addToQueueCallback;
    this._onLoadDeck = loadDeckCallback || (() => {});
    this.tracks = Array.isArray(manifest) ? manifest : [];
    this._fillGenreFilter();
    this._render();
    this._bindImport();
    this._autoDiscover();
    this._loadUploaded().then(() => {
      this._warmupChorus();
      // Сообщаем, что библиотека собрана полностью: очередь может обновить
      // blob-ссылки загруженных треков.
      document.dispatchEvent(new CustomEvent('dj-library-ready'));
    });
  },

  // Подтягивает треки, ранее сохранённые в браузере (IndexedDB).
  async _loadUploaded() {
    if (!window.DJUploads) return;
    try {
      const uploaded = await window.DJUploads.loadAll();
      if (uploaded.length === 0) return;
      // Не дублируем по названию.
      const existing = new Set(this.tracks.filter((t) => t.uploaded).map((t) => t.title));
      const fresh = uploaded.filter((t) => !existing.has(t.title));
      if (fresh.length === 0) return;
      this.tracks.push(...fresh);
      this._fillGenreFilter();
      this._render();
      console.log(`Из хранилища браузера загружено треков: ${fresh.length}`);
    } catch (e) {
      console.warn('Хранилище браузера недоступно:', e);
    }
  },

  // Массовый автоприпев: у треков без chorusStart заранее считаем самый
  // энергичный фрагмент, чтобы первое же сведение врубало припев.
  _warmupChorus() {
    // Небольшая задержка: даём странице загрузиться, трекам — появиться
    // и от автоподхвата, и от хранилища.
    setTimeout(() => {
      const players = window.DJPlayer;
      if (!players || typeof players.warmupChorus !== 'function') return;
      const withoutChorus = this.tracks.filter((t) => {
        const c = Number(t.chorusStart);
        return !(Number.isFinite(c) && c > 0);
      });
      players.warmupChorus(withoutChorus);
    }, 3000);
  },

  // Автоподхват: спрашивает сервер, какие аудиофайлы лежат в music/ (когда
  // сайт открыт через «Пуск сайта.cmd»), и добавляет в библиотеку те,
  // которых ещё нет в манифесте. Новые треки появляются сами — достаточно
  // положить файл в папку и обновить страницу. На file:// сервера нет —
  // тихо пропускаем.
  async _autoDiscover() {
    let files;
    try {
      const res = await fetch('api/tracks');
      if (!res.ok) return;
      files = await res.json();
    } catch {
      return; // file:// или сервер без API — работаем по манифесту
    }
    const known = new Set(this.tracks.map((t) => t.file));
    const fresh = files
      .filter((f) => !known.has(f))
      .map((f) => this._trackFromFile({ name: f, webkitRelativePath: '' }));
    if (fresh.length === 0) return;
    this.tracks.push(...fresh);
    this._fillGenreFilter();
    this._render();
    console.log(`Автоматически добавлено новых треков: ${fresh.length}`);
  },

  getTracks() {
    return this.tracks;
  },

  bindLibraryControls() {
    document.getElementById('search').addEventListener('input', () => this._render());
    document.getElementById('genre-filter').addEventListener('change', () => this._render());
  },

  _fillGenreFilter() {
    const select = document.getElementById('genre-filter');
    const current = select.value;
    // Пересобираем список заново (а не дописываем): иначе при многократных
    // вызовах (автоподхват, хранилище, импорт) опции дублируются.
    select.innerHTML = '<option value="">Все жанры</option>';
    const genres = [...new Set(this.tracks.map((t) => t.genre).filter(Boolean))];
    for (const g of genres) {
      const opt = document.createElement('option');
      opt.value = g;
      opt.textContent = g;
      select.appendChild(opt);
    }
    select.value = current; // сохраняем выбранный жанр, если он ещё есть
    if (select.selectedIndex === -1) select.value = '';
  },

  _render() {
    const list = document.getElementById('library-list');
    const empty = document.getElementById('library-empty');
    const query = document.getElementById('search').value.trim().toLowerCase();
    const genre = document.getElementById('genre-filter').value;

    const filtered = this.tracks.filter((t) => {
      const matchQuery =
        !query ||
        t.title.toLowerCase().includes(query) ||
        (t.artist || '').toLowerCase().includes(query);
      const matchGenre = !genre || t.genre === genre;
      return matchQuery && matchGenre;
    });

    document.getElementById('library-count').textContent = filtered.length;
    list.innerHTML = '';
    empty.classList.toggle('hidden', this.tracks.length > 0);

    for (const t of filtered) {
      const row = document.createElement('div');
      row.className = 'track';

      const info = document.createElement('div');
      info.className = 'track__info';
      info.innerHTML = `
        <div class="track__name"></div>
        <div class="track__artist"></div>`;
      info.querySelector('.track__name').textContent = t.title;
      info.querySelector('.track__artist').textContent = t.artist || '—';
      row.appendChild(info);

      const tags = document.createElement('div');
      tags.className = 'track__tags';
      if (t.genre) {
        const g = document.createElement('span');
        g.className = 'tag';
        g.textContent = t.genre;
        tags.appendChild(g);
      }
      if (t.bpm) {
        const bpm = document.createElement('span');
        bpm.className = 'tag';
        bpm.textContent = `${t.bpm} BPM`;
        tags.appendChild(bpm);
      }
      row.appendChild(tags);

      const actions = document.createElement('div');
      actions.className = 'track__actions';

      const toA = document.createElement('button');
      toA.className = 'btn';
      toA.title = 'Поставить на деку A';
      toA.textContent = 'A';
      toA.addEventListener('click', () => this._onLoadDeck('A', t));
      actions.appendChild(toA);

      const toB = document.createElement('button');
      toB.className = 'btn';
      toB.title = 'Поставить на деку B';
      toB.textContent = 'B';
      toB.addEventListener('click', () => this._onLoadDeck('B', t));
      actions.appendChild(toB);

      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.innerHTML = '<svg class="svg-icon"><use href="#i-plus"></use></svg>Очередь';
      btn.addEventListener('click', () => this._onAddToQueue(t));
      actions.appendChild(btn);

      const del = document.createElement('button');
      del.className = 'btn btn--ghost track__delete';
      del.title = 'Удалить из библиотеки';
      del.innerHTML = '<svg class="svg-icon"><use href="#i-trash"></use></svg>';
      del.addEventListener('click', () => this._removeTrack(t));
      actions.appendChild(del);

      row.appendChild(actions);

      list.appendChild(row);
    }
  },

  // Удаляет трек из библиотеки. Загруженные в браузере — также из хранилища
  // (IndexedDB), чтобы после перезагрузки он не вернулся.
  async _removeTrack(track) {
    // Нельзя удалить трек, который сейчас стоит на деке — сначала сведите
    // или поставьте другой.
    const onDeck = window.DJPlayer.isTrackOnDeck(track);
    if (onDeck) {
      const status = document.getElementById('deck-status');
      status.textContent = 'Трек на деке ' + onDeck + ' — сначала уберите его оттуда';
      setTimeout(() => { status.textContent = 'Готов к запуску'; }, 4000);
      return;
    }

    const idx = this.tracks.findIndex((x) =>
      (x.uploaded ? x.storedAs : x.file) === (track.uploaded ? track.storedAs : track.file)
    );
    if (idx === -1) return;
    this.tracks.splice(idx, 1);

    // Убираем из очереди тоже.
    if (window.DJPlayer.removeFromQueueByTrack) {
      window.DJPlayer.removeFromQueueByTrack(track);
    }

    if (track.uploaded && track.storedAs && window.DJUploads) {
      try {
        await window.DJUploads.deleteBlob(track.storedAs);
      } catch (e) {
        console.warn('Не удалось удалить файл из хранилища:', e);
      }
    }

    this._render();
    const status = document.getElementById('deck-status');
    status.textContent = `Удалено: ${track.title}`;
    setTimeout(() => { status.textContent = 'Готов к запуску'; }, 3000);
  },

  // ---------- Импорт треков ----------
  // Выбираем mp3 через окно выбора файлов: треки сразу попадают в библиотеку
  // и в файл-манифест не нужно лезть руками (код для manifest.js — запасной путь).

  _bindImport() {
    const modal = document.getElementById('import-modal');
    const input = document.getElementById('import-input');

    // Страховка: окно всегда стартует закрытым, даже если что-то пошло не так.
    modal.classList.add('hidden');

    document.getElementById('btn-import').addEventListener('click', () => {
      modal.classList.remove('hidden');
      document.getElementById('import-result').classList.add('hidden');
    });
    document.getElementById('btn-import-close').addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
    // Esc тоже закрывает окно.
    document.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') modal.classList.add('hidden');
    });

    document.getElementById('btn-import-pick').addEventListener('click', () => input.click());

    // Файлы сохраняются в браузере (IndexedDB): после перезагрузки они
    // останутся в библиотеке — ничего вставлять в код не нужно.
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      if (files.length === 0) return;
      this._saveUploadedFiles(files);
      input.value = '';
    });

    // Перетаскивание файлов в любое место страницы — тоже добавляет.
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => {
      e.preventDefault();
      if (e.dataTransfer && e.dataTransfer.files.length > 0) {
        this._saveUploadedFiles(Array.from(e.dataTransfer.files));
      }
    });

    document.getElementById('btn-import-copy').addEventListener('click', () => this._copyImportCode());
  },

  // Сохраняет файлы в IndexedDB и добавляет в библиотеку.
  // Дубликаты (уже в библиотеке / уже сохранён в браузере) не добавляются,
  // пользователь получает отчёт.
  async _saveUploadedFiles(files) {
    const audio = Array.from(files || []).filter((f) => /\.(mp3|ogg|wav|m4a|flac)$/i.test(f.name));
    if (audio.length === 0) return;

    let saved = 0;
    let dup = 0;
    let failed = 0;

    if (!window.DJUploads) {
      // Модуль хранилища недоступен — работаем по-старому (до перезагрузки).
      const entries = audio.map((f) => this._trackFromFile(f));
      for (const t of entries) {
        if (this._isDuplicate(t)) { dup++; continue; }
        this.tracks.push(t);
        saved++;
      }
      this._render();
      this._reportImport(saved, dup);
      return;
    }

    try {
      const tracks = await window.DJUploads.saveFiles(audio);
      const existing = new Set(
        this.tracks.map((t) => (t.uploaded ? t.storedAs : t.file)).filter(Boolean)
      );
      // Отдельная проверка «по смыслу»: загруженный трек может дублировать
      // файловый из манифеста (файла на сервере может не быть — на GitHub
      // mp3 не хранятся). Сравниваем по исполнителю + названию.
      const titles = new Set(
        this.tracks.map((t) => ((t.artist || '') + ' — ' + t.title).toLowerCase())
      );
      for (const t of tracks) {
        if (existing.has(t.storedAs)) { dup++; continue; }
        const meaning = ((t.artist || '') + ' — ' + t.title).toLowerCase();
        if (titles.has(meaning)) {
          // Загруженная версия заменяет файловую: у неё есть реальный источник.
          const stale = this.tracks.findIndex((x) => {
            return !x.uploaded &&
              ((x.artist || '') + ' — ' + x.title).toLowerCase() === meaning;
          });
          if (stale !== -1) this.tracks.splice(stale, 1);
          dup++;
          continue;
        }
        this.tracks.push(t);
        existing.add(t.storedAs);
        titles.add(meaning);
        saved++;
      }
      this._fillGenreFilter();
      this._render();
      this._reportImport(saved, dup, failed);
    } catch (e) {
      console.warn('Не удалось сохранить треки в хранилище:', e);
      failed = audio.length;
      this._reportImport(saved, dup, failed);
    }
  },

  // Дубликат = тот же файл уже в библиотеке (по имени файла/ключу хранилища).
  _isDuplicate(track) {
    const key = track.uploaded ? track.storedAs : track.file;
    return this.tracks.some((x) => (x.uploaded ? x.storedAs : x.file) === key);
  },

  // Отчёт о добавлении: что сохранено, что пропущено как дубликат.
  _reportImport(saved, dup, failed) {
    const status = document.getElementById('deck-status');
    let msg = '';
    if (saved > 0) msg += `Добавлено: ${saved}`;
    if (dup > 0) msg += `${msg ? ' · ' : ''}Дубликатов пропущено: ${dup}`;
    if (failed > 0) msg += `${msg ? ' · ' : ''}Ошибок: ${failed}`;
    status.textContent = msg || 'Нечего добавлять';
    setTimeout(() => { status.textContent = 'Готов к запуску'; }, 4000);
  },

  // Добавляет выбранные файлы в библиотеку сразу, без правки manifest.js руками.
  _addImportedTracks(entries) {
    let added = 0;
    for (const t of entries) {
      if (this.tracks.some((x) => x.file === t.file)) continue;
      this.tracks.push(t);
      added++;
    }
    this._render();
    if (added > 0) {
      const status = document.getElementById('deck-status');
      status.textContent = `Добавлено: ${added}`;
      setTimeout(() => { status.textContent = 'Готов к запуску'; }, 3000);
    }
  },

  // «Soul - Заплаканная (кавер).mp3» → artist «Soul», title «Заплаканная (кавер)»
  // chorusStart не извлечь из имени файла — его дописывают в manifest.js,
  // чтобы микс врубал трек прямо с припева.
  _trackFromFile(f) {
    const base = f.name.replace(/\.(mp3|ogg|wav|m4a|flac)$/i, '');
    const parts = base.split(' - ');
    const artist = parts.length > 1 ? parts[0].trim() : '';
    const title = (parts.length > 1 ? parts.slice(1).join(' - ') : base).trim();
    const relPath = f.webkitRelativePath || f.name;
    const inMusic = relPath.includes('/');
    return {
      file: inMusic ? relPath.slice(relPath.indexOf('/') + 1) : f.name,
      title: title || f.name,
      artist,
      genre: '',
      bpm: '',
      chorusStart: '',
    };
  },

  _showImportResult(entries) {
    const code =
      '// Треки библиотеки. chorusStart — секунда припева (для переходов «как в клубе»).\n' +
      'window.DJ_MANIFEST = [\n' +
      entries.map((t) => '  ' + JSON.stringify(t, null, 2).replace(/\n/g, '\n  ')).join(',\n') +
      '\n];\n';

    document.getElementById('import-result-text').textContent =
      `Готово: ${entries.length}. Скопируйте код и вставьте в файл music/manifest.js вместо его содержимого.`;
    document.getElementById('import-code').textContent = code;
    document.getElementById('import-result').classList.remove('hidden');

    this._importCode = code;
  },

  async _copyImportCode() {
    const code = this._importCode || '';
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // Резерв для старых браузеров / file://
      const ta = document.createElement('textarea');
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    const btn = document.getElementById('btn-import-copy');
    const old = btn.innerHTML;
    btn.innerHTML = '<svg class="svg-icon"><use href="#i-check"></use></svg>Скопировано';
    setTimeout(() => { btn.innerHTML = old; }, 1500);
  },
};

})();
