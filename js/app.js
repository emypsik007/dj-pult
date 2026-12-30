// Точка входа: связывает библиотеку, плеер и хранилище настроек.
// Глобальный объект: DJApp.
// Код обёрнут в (function(){...})(), чтобы переменные не попадали в общую
// область видимости страницы и не конфликтовали с другими скриптами.

(function () {

const settings = window.DJStorage.load();

// Для сохранения очередь очищается от мёртвых ссылок: blob-URL загруженных
// треков живут только до перезагрузки, поэтому сохраняем стабильный ключ
// (storedAs), а не сам URL.
function persist() {
  const queue = window.DJPlayer.getQueue().map((t) => ({
    file: t.uploaded ? t.storedAs : t.file,
    title: t.title,
    artist: t.artist,
    genre: t.genre,
    bpm: t.bpm,
    chorusStart: t.chorusStart,
    uploaded: !!t.uploaded,
  }));
  window.DJStorage.save({
    ...window.DJPlayer.getSettings(),
    queue,
  });
}

window.DJPlayer.init(settings, persist);

// Прогресс анализа треков: обновляем мета-строку деки, если трек там стоит
// (BPM и припев появляются по мере анализа).
window.DJPlayer.setAnalysisProgressHandler((track, p) => {
  for (const id of ['A', 'B']) {
    if (window.DJPlayer.isTrackOnDeck(track) === id) {
      window.DJPlayer.updateDeckMeta(id, track);
      window.DJPlayer.drawWave(id, track); // волна появляется после анализа
    }
  }
  if (p >= 1) window.DJPlayer.waveStatus('Проанализировано: ' + track.title);
});

// Очередь восстанавливаем после того, как библиотека подтянет загруженные
// треки: иначе blob-ссылки для них ещё не созданы. restoreQueueResolving
// сам дождётся готовности (событие dj-library-ready).
window.DJPlayer.restoreQueue(settings.queue);
window.addEventListener('dj-library-ready', () => {
  window.DJPlayer.refreshQueueLinks(settings.queue);
});

window.DJLibrary.init(window.DJ_MANIFEST, (track) => window.DJPlayer.addToQueue(track), (deckId, track) => window.DJPlayer.loadOnDeck(deckId, track));
window.DJLibrary.bindLibraryControls();

document.getElementById('btn-clear-queue').addEventListener('click', () => window.DJPlayer.clearQueue());
document.getElementById('btn-stop').addEventListener('click', () => window.DJPlayer.stopAll());
document.getElementById('btn-fullscreen').addEventListener('click', toggleFullscreen);

// Горячие клавиши: за пультом руки заняты.
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
  if (e.code === 'Space') {
    e.preventDefault();
    window.DJPlayer.togglePlay();
  } else if (e.code === 'KeyS') {
    window.DJPlayer.stopAll();
  } else if (e.code === 'KeyN') {
    window.DJPlayer.skipToNext();
  } else if (e.code === 'KeyF') {
    toggleFullscreen();
  }
});

function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen();
  } else {
    document.documentElement.requestFullscreen();
  }
}

})();
