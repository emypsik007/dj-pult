// Плеер с двумя деками (A/B).
// Сведение — только по кнопке «Свести сейчас»: дека A раскачивается
// (бас и хвост), затем вступает дека B с припева/указанной секунды,
// а трек A уходит с наложением и обрывается с эхо-хвостом.
// Глобальный объект: DJPlayer.
// Код обёрнут в (function(){...})(), чтобы переменные не конфликтовали.

(function () {

const audioA = document.getElementById('audio-a');
const audioB = document.getElementById('audio-b');

const els = {
  status: document.getElementById('deck-status'),
  play: document.getElementById('btn-play'),
  next: document.getElementById('btn-next'),
  mixNow: document.getElementById('btn-mix-now'),
  queueCount: document.getElementById('queue-count'),
  queueList: document.getElementById('queue-list'),
  queueEmpty: document.getElementById('queue-empty'),
  volumeA: document.getElementById('deck-a-volume'),
  volumeB: document.getElementById('deck-b-volume'),
  mixOverlay: document.getElementById('mix-overlay'),
  pumpA: document.getElementById('deck-a-pump'),
  startB: document.getElementById('deck-b-start'),
  vuA: document.getElementById('deck-a-vu'),
  vuB: document.getElementById('deck-b-vu'),
  crossA: document.getElementById('cross-a'),
  crossB: document.getElementById('cross-b'),
  partyClock: document.getElementById('party-clock'),
};

const decks = {
  A: {
    audio: audioA,
    panel: document.getElementById('deck-a'),
    trackEl: document.getElementById('deck-a-track'),
    metaEl: document.getElementById('deck-a-meta'),
    barEl: document.getElementById('deck-a-bar'),
    timeEl: document.getElementById('deck-a-time'),
    vuEl: document.getElementById('deck-a-vu'),
    waveEl: document.getElementById('deck-a-wave'),
    track: null,
  },
  B: {
    audio: audioB,
    panel: document.getElementById('deck-b'),
    trackEl: document.getElementById('deck-b-track'),
    metaEl: document.getElementById('deck-b-meta'),
    barEl: document.getElementById('deck-b-bar'),
    timeEl: document.getElementById('deck-b-time'),
    vuEl: document.getElementById('deck-b-vu'),
    waveEl: document.getElementById('deck-b-wave'),
    track: null,
  },
};

// VU-метры: 12 полосок на деку, уровень обновляется в tick.
const VU_BARS = 12;

function buildVuMeters() {
  for (const id of ['A', 'B']) {
    const vu = decks[id].vuEl;
    if (!vu || vu.children.length > 0) continue;
    for (let i = 0; i < VU_BARS; i++) {
      const bar = document.createElement('span');
      // Последние 3 полоски — «красная зона».
      if (i >= VU_BARS - 3) bar.classList.add('hot');
      vu.appendChild(bar);
    }
  }
}

// Часы вечеринки: время с момента включения «Играть».
let partyStart = null;

function fmtParty(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return (h > 0 ? String(h).padStart(2, '0') + ':' : '') +
    String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

let active = 'A';       // какая дека сейчас основная
let isPlaying = false;
let mixing = false;     // идёт ли наложение прямо сейчас
let pumping = false;    // идёт ли раскачка перед переходом
let queue = [];         // очередь из { file, title, artist, genre, bpm, chorusStart }
const mixTimers = [];   // таймеры раскачки: пауза отменяет их все

let settings = {
  volumeA: 90,
  volumeB: 90,
  mixOverlay: 8,        // сколько секунд треки играют вместе
  pumpA: 4,             // сколько секунд длится build-up перед переходом
  startB: '',           // секунда старта деки B; пусто — с припева
  autoSync: true,       // подгонять темп и фразы B под A
};

let onSettingsChanged = () => {};

window.DJPlayer = {
  init(initialSettings, settingsChangedCallback) {
    settings = { ...settings, ...initialSettings };
    onSettingsChanged = settingsChangedCallback;

    els.volumeA.value = settings.volumeA;
    els.volumeB.value = settings.volumeB;
    els.mixOverlay.value = settings.mixOverlay;
    els.pumpA.value = settings.pumpA;
    if (els.startB) els.startB.value = settings.startB;

    audioA.volume = settings.volumeA / 100;
    audioB.volume = 0;

    els.play.addEventListener('click', togglePlay);
    els.next.addEventListener('click', skipToNext);
    els.mixNow.addEventListener('click', mixNow);

    els.mixOverlay.addEventListener('input', () => {
      settings.mixOverlay = clampNumber(els.mixOverlay, 2, 30, 8);
      onSettingsChanged();
    });
    els.pumpA.addEventListener('input', () => {
      settings.pumpA = clampNumber(els.pumpA, 1, 20, 4);
      onSettingsChanged();
    });
    if (els.pumpDuration) {
      els.pumpDuration.addEventListener('input', () => {
        settings.pumpA = clampNumber(els.pumpDuration, 1, 20, 4);
        if (els.pumpA) els.pumpA.value = settings.pumpA;
        onSettingsChanged();
      });
    }
    if (els.startB) {
      els.startB.addEventListener('input', () => {
        settings.startB = els.startB.value === '' ? '' : String(clampNumber(els.startB, 0, 3600, 0));
        onSettingsChanged();
      });
    }
    // Автосинхронизация BPM (в микшере).
    const autoSync = document.getElementById('auto-sync');
    if (autoSync) {
      autoSync.checked = settings.autoSync;
      autoSync.addEventListener('change', () => {
        settings.autoSync = autoSync.checked;
        onSettingsChanged();
      });
    }
    els.volumeA.addEventListener('input', () => {
      settings.volumeA = Number(els.volumeA.value);
      applyVolume('A');
      onSettingsChanged();
    });
    els.volumeB.addEventListener('input', () => {
      settings.volumeB = Number(els.volumeB.value);
      applyVolume('B');
      onSettingsChanged();
    });

    // Тик: полосы времени, VU-метры, часы, страховка автоподхвата.
    buildVuMeters();
    setInterval(tick, 500);
    bindSeek();
    bindAudioEvents();
  },

  getQueue() {
    return queue;
  },

  // Актуальные настройки плеера — для сохранения в localStorage.
  getSettings() {
    return { ...settings };
  },

  restoreQueue(savedQueue) {
    queue = Array.isArray(savedQueue) ? savedQueue : [];
    renderQueue();
  },

  // Обновляет blob-ссылки загруженных треков в очереди: после перезагрузки
  // страницы сохранённые blob-URL мертвы. Для каждого uploaded-трека ищем
  // свежий трек в библиотеке (по storedAs) и подменяем источник; если трек
  // из хранилища удалён — убираем его из очереди, иначе он «не включится».
  refreshQueueLinks(savedQueue) {
    if (!Array.isArray(savedQueue)) return;
    const library = window.DJLibrary ? window.DJLibrary.getTracks() : [];
    let fixed = 0;
    const alive = [];
    for (const q of queue) {
      if (!q.uploaded) { alive.push(q); continue; }
      const fresh = library.find((t) => t.uploaded && t.storedAs === q.storedAs);
      if (fresh) {
        q.file = fresh.file; // новый живой blob-URL
        fixed++;
        alive.push(q);
      } else {
        console.log(`Очередь: трек удалён из хранилища, убран из очереди: ${q.title}`);
      }
    }
    queue = alive;
    if (fixed > 0) {
      console.log(`Очередь: обновлено ссылок на загруженные треки: ${fixed}`);
    }
    renderQueue();
  },

  clearQueue() {
    queue = [];
    renderQueue();
    onSettingsChanged();
  },

  addToQueue(track) {
    queue.push(track);
    renderQueue();
    onSettingsChanged();
  },

  togglePlay() {
    togglePlay();
  },

  // Полный стоп: обе деки в начало, отмена раскачки/наложения, сброс часов.
  stopAll() {
    stopAll();
  },

  skipToNext() {
    skipToNext();
  },

  mixNow() {
    mixNow();
  },

  // Массовый анализ треков (BPM + припев + волна) по одному, в фоне.
  warmupChorus(trackList) {
    const list = trackList || [];
    let i = 0;
    const next = () => {
      if (i >= list.length) return;
      const t = list[i++];
      if (t.analysis || t._analyzing) { setTimeout(next, 50); return; }
      warmupTrack(t);
      // Анализ одного трека занимает секунды; между треками — пауза,
      // чтобы не душить интерфейс и сеть.
      setTimeout(next, 1500);
    };
    next();
  },

  // Подключение индикатора прогресса анализа (вызывает библиотека).
  setAnalysisProgressHandler(fn) {
    onAnalysisProgress = fn;
  },

  // Обновить мета-строку деки (после анализа).
  updateDeckMeta(deckId, track) {
    updateDeckMeta(deckId, track);
  },

  // Перерисовать волну деки.
  drawWave(deckId, track) {
    drawWave(deckId, track);
  },

  // Короткое сообщение в статус (прогресс анализа и пр.).
  waveStatus(msg) {
    els.status.textContent = msg;
    setTimeout(() => { els.status.textContent = 'Готов к запуску'; }, 2500);
  },

  // Ставит выбранный трек на указанную деку (кнопки A/B в списке).
  loadOnDeck(deckId, track) {
    loadOnDeck(deckId, track);
  },

  // Стоит ли трек сейчас на какой-то деке (для запрета удаления).
  isTrackOnDeck(track) {
    for (const id of ['A', 'B']) {
      const t = decks[id].track;
      if (!t) continue;
      const key = (x) => (x.uploaded ? x.storedAs : x.file);
      if (key(t) === key(track)) return id;
    }
    return null;
  },

  // Убирает трек из очереди (при удалении из библиотеки).
  removeFromQueueByTrack(track) {
    const key = (x) => (x.uploaded ? x.storedAs : x.file);
    const idx = queue.findIndex((x) => key(x) === key(track));
    if (idx !== -1) {
      queue.splice(idx, 1);
      renderQueue();
    }
  },
};

function clampNumber(input, min, max, fallback) {
  const n = Number(input.value);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  input.value = clamped;
  return clamped;
}

// ---------- Очередь ----------

function removeFromQueue(index) {
  queue.splice(index, 1);
  renderQueue();
  onSettingsChanged();
}

// Автоподхват: заполняет деки из очереди по порядку.
// Правило вечера: активная дека пуста/отыграла → 1-й трек очереди идёт на
// неё (и продолжает звучать), 2-й трек — на свободную (готов к сведению).
// Вызывается после естественного конца трека и при «Играть».
function autoRefillDecks() {
  const deck = decks[active];
  const standby = active === 'A' ? 'B' : 'A';
  const finished = deck.track && deck.audio.duration &&
    deck.audio.currentTime >= deck.audio.duration - 0.2;

  // 1-й трек очереди → на активную деку (если та пуста или отыграла).
  if (!deck.track || finished) {
    const first = nextTrackFromQueue();
    if (!first) {
      // Очередь пуста: если на свободной деке есть трек — продолжаем им.
      const sd = decks[standby];
      if (sd.track) {
        deck.track = null;
        active = standby;
        return true;
      }
      return false;
    }
    loadDeck(active, first);
    renderQueue();
  }

  // 2-й трек очереди → на свободную деку.
  prepareStandbyDeck();
  return true;
}

function renderQueue() {
  els.queueCount.textContent = queue.length;
  els.queueList.innerHTML = '';
  els.queueEmpty.classList.toggle('hidden', queue.length > 0);

  queue.forEach((t, i) => {
    const li = document.createElement('li');

    const idx = document.createElement('span');
    idx.className = 'queue__index';
    idx.textContent = `${i + 1}.`;
    li.appendChild(idx);

    const name = document.createElement('span');
    name.className = 'queue__name';
    name.textContent = `${t.artist ? t.artist + ' — ' : ''}${t.title}`;
    li.appendChild(name);

    for (const deckId of ['A', 'B']) {
      const toDeck = document.createElement('button');
      toDeck.className = 'queue__deck';
      toDeck.textContent = deckId;
      toDeck.title = 'Поставить на деку ' + deckId;
      toDeck.addEventListener('click', () => {
        removeFromQueue(i);
        loadOnDeck(deckId, t);
      });
      li.appendChild(toDeck);
    }

    const remove = document.createElement('button');
    remove.className = 'queue__remove';
    remove.innerHTML = '<svg class="svg-icon"><use href="#i-x"></use></svg>';
    remove.title = 'Убрать из очереди';
    remove.addEventListener('click', () => removeFromQueue(i));
    li.appendChild(remove);

    els.queueList.appendChild(li);
  });
}

function nextTrackFromQueue() {
  // Только очередь: что добавили первым — то и вступит следующим.
  // Случайный выбор из библиотеки убран: за пультом порядок должен быть
  // предсказуемым.
  return queue.shift() ?? null;
}

// ---------- Загрузка трека на деку ----------

function loadDeck(deckId, track) {
  const deck = decks[deckId];
  deck.track = track;
  // Загруженные в браузере треки приходят blob-URL, файловые — через music/.
  deck.audio.src = track.uploaded
    ? track.file
    : encodeURI('music/' + track.file);
  deck.trackEl.textContent = track.title;
  updateDeckMeta(deckId, track);
  updateDeckBar(deckId, 0, 0);
  drawWave(deckId, track);
}

// Мета-строка деки: исполнитель · жанр · BPM · припев · готовность анализа.
function updateDeckMeta(deckId, track) {
  const deck = decks[deckId];
  const parts = [track.artist, track.genre];
  const bpm = effectiveBpm(track);
  if (bpm) parts.push(bpm + ' BPM');
  const chorus = Number(track.chorusStart) ||
    (track.analysis && track.analysis.chorusStart) || 0;
  if (chorus > 0) parts.push('припев ~' + fmt(chorus));
  if (track._analyzing && !track.analysis) parts.push('анализ…');
  deck.metaEl.textContent = parts.filter(Boolean).join(' · ');
}

// Отрисовка звуковой волны трека на канвасе деки: пики из анализа,
// метка припева (лайм), позиция воспроизведения обновляется в tick.
// Без анализа — рисуем «спокойную» заглушку.
function drawWave(deckId, track) {
  const canvas = decks[deckId].waveEl;
  if (!canvas) return;
  requestAnimationFrame(() => renderWave(deckId, track));
}

function renderWave(deckId, track) {
  const canvas = decks[deckId].waveEl;
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 300;
  const h = canvas.height;
  canvas.width = w * dpr;
  canvas.style.height = h + 'px';
  const ctx2d = canvas.getContext('2d');
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx2d.clearRect(0, 0, w, h);

  const color = deckId === 'A' ? 'rgba(34, 211, 238, 0.75)' : 'rgba(244, 114, 182, 0.75)';
  const dim = 'rgba(139, 147, 167, 0.3)';
  const mid = h / 2;

  const an = track && track.analysis;
  const peaks = an && an.peaks && an.peaks.length ? an.peaks : null;
  const duration = an && an.duration ? an.duration : (track ? decks[deckId].audio.duration || 0 : 0);

  // Волна: пики от центра.
  ctx2d.fillStyle = peaks ? color : dim;
  const n = peaks ? peaks.length : 120;
  const barW = w / n;
  for (let i = 0; i < n; i++) {
    const p = peaks ? peaks[i] : 0.1 + 0.08 * Math.sin(i / 4);
    const bh = Math.max(2, p * (h - 6));
    ctx2d.fillRect(i * barW + 0.5, mid - bh / 2, Math.max(1, barW - 1), bh);
  }

  // Метка припева.
  const chorus = Number(track && track.chorusStart) ||
    (an && an.chorusStart) || 0;
  if (chorus > 0 && duration > 0) {
    const x = (chorus / duration) * w;
    ctx2d.fillStyle = 'rgba(163, 230, 53, 0.95)';
    ctx2d.fillRect(x - 1, 0, 2, h);
  }
}

// Позиция воспроизведения на волне (вызывается из tick).
function updateWavePosition(deckId) {
  const deck = decks[deckId];
  const canvas = deck.waveEl;
  if (!canvas || !deck.track) return;
  // Быстрая перерисовка только с маркером позиции (волна кэшируется в offscreen
  // не требуется — рендер лёгкий, 120 прямоугольников).
  renderWaveWithPos(deckId, deck.track);
}

function renderWaveWithPos(deckId, track) {
  const canvas = decks[deckId].waveEl;
  if (!canvas) return;
  const audio = decks[deckId].audio;
  const duration = audio.duration || (track.analysis && track.analysis.duration) || 0;
  if (!duration) return;
  renderWave(deckId, track);
  const ctx2d = canvas.getContext('2d');
  const w = canvas.clientWidth || 300;
  const h = canvas.height;
  const x = (audio.currentTime / duration) * w;
  ctx2d.fillStyle = '#ffffff';
  ctx2d.fillRect(x - 1, 0, 2, h);
}

// Трек закончился сам (без сведения): автоподхват из очереди — 1-й трек
// на активную деку (играет сразу), 2-й — на свободную.
function bindAudioEvents() {
  for (const id of ['A', 'B']) {
    decks[id].audio.addEventListener('ended', () => {
      // Во время раскачки или наложения «ended» уходящего трека игнорируем:
      // сведение управляет деками само, автоподхват его сломает.
      if (mixing || pumping) return;
      if (id !== active || !isPlaying) return;
      // Дека отыграла: автоподхват и продолжаем вечер без паузы.
      // Новый трек играет С НАЧАЛА (это обычная смена песни, не сведение).
      if (autoRefillDecks()) {
        const deck = decks[active];
        playDeck(active);
        softStart(active, 600);
        els.status.textContent = 'Играет: ' + (deck.track.title || '');
      } else {
        isPlaying = false;
        updatePlayButton();
        els.status.textContent = 'Треки закончились — очередь пуста';
        els.status.classList.remove('live');
        onSettingsChanged();
      }
    });
    decks[id].audio.addEventListener('error', () => {
      const t = decks[id].track;
      if (t) {
        els.status.textContent = `Не удалось загрузить: ${t.title}`;
        // Автоматически перекидываем на следующий из очереди, чтобы вечер
        // не вставал из-за битого файла.
        if (id === active && isPlaying && !mixing) {
          setTimeout(() => skipToNext(), 1500);
        }
      }
    });
  }
}

// Ставит выбранный трек на деку (кнопки A/B в библиотеке и очереди).
function loadOnDeck(deckId, track) {
  if (mixing) return;
  const deck = decks[deckId];
  const isActive = deckId === active;
  const wasEmpty = !deck.track;

  // Ручная расстановка определяет, какая дека «главная»: нажали «На деку A»
  // при игре на B — следующий «Играть» продолжит с A. Раньше active
  // оставался на прошлой деке и игрок слышал не ту («играет B вместо A»).
  if (!isPlaying && !mixing) {
    active = deckId;
  }

  loadDeck(deckId, track);

  if (isActive && isPlaying && !wasEmpty) {
    // Дека играет другим треком: останавливаем его, новый готов к запуску
    // (пользователь запустит кнопкой «Играть» или сведением).
    deck.audio.pause();
  }
  if (isActive && isPlaying && wasEmpty) {
    // Дека была пустой: новый трек звучит сразу с плавным входом.
    deck.audio.volume = 0;
    deck.audio.play();
    softStart(deckId, 600);
  }
  if (isActive && settings.startB !== '' && deckId === 'B') {
    deck.audio.currentTime = Number(settings.startB);
  }
  updateDeckPanels();
  onSettingsChanged();
}

// ---------- Громкость ----------

function deckBaseVolume(deckId) {
  const v = deckId === 'A' ? settings.volumeA : settings.volumeB;
  return v / 100;
}

// Единственное место, где громкость элемента связывается с настройками:
// применяем базовую громкость деки. Лечит «звук на минимуме при старте» —
// значение элемента и настройка всегда совпадают.
function applyVolume(deckId) {
  const target = deckBaseVolume(deckId);
  decks[deckId].audio.volume = target;
  const input = deckId === 'A' ? els.volumeA : els.volumeB;
  input.value = Math.round(target * 100);
}

// Плавный вход/выход громкости за durationMs. onDone вызывается один раз.
function rampVolume(deckId, from, to, durationMs, onDone) {
  const audio = decks[deckId].audio;
  const startedAt = performance.now();
  const step = () => {
    if (audio.paused) return;
    const t = Math.min(1, (performance.now() - startedAt) / durationMs);
    const eased = Math.sin(t * Math.PI / 2);
    audio.volume = from + (to - from) * eased;
    if (t < 1) {
      requestAnimationFrame(step);
    } else if (onDone) {
      onDone();
    }
  };
  requestAnimationFrame(step);
}

function softStart(deckId, durationMs) {
  rampVolume(deckId, deckBaseVolume(deckId) * 0.2, deckBaseVolume(deckId), durationMs || 1000);
}

// ---------- Web Audio: раскачка и эхо ----------

// Контекст создаётся при первом действии пользователя: браузеры блокируют
// аудио до клика.
let audioCtx = null;

function ensureCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}

function deckChain(deckId) {
  const deck = decks[deckId];
  if (deck.filterNode) return deck;
  const ctx = ensureCtx();
  const src = ctx.createMediaElementSource(deck.audio);

  // Lowpass: раскачка баса и «провалы».
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 22050;

  // Highpass: bass swap — уходящий трек отдаёт свой бас новой деке.
  const hpf = ctx.createBiquadFilter();
  hpf.type = 'highpass';
  hpf.frequency.value = 20; // по умолчанию — весь спектр

  // Стерео-панорама: автопан и качели при сведении.
  const panner = ctx.createStereoPanner();

  // Прямой сигнал с общей громкостью.
  const dry = ctx.createGain();

  // Эхо (delay + feedback) для обрыва.
  const delay = ctx.createDelay(2.0);
  const feedback = ctx.createGain();
  feedback.gain.value = 0.45;
  const delayMix = ctx.createGain();
  delayMix.gain.value = 0;

  // Reverb: свёрточный, импульс генерируется (2 с затухающий шум).
  const reverb = ctx.createConvolver();
  reverb.buffer = makeReverbImpulse(ctx, 2.2);
  const reverbMix = ctx.createGain();
  reverbMix.gain.value = 0;

  src.connect(filter);
  filter.connect(hpf);
  hpf.connect(panner);
  panner.connect(dry);
  dry.connect(ctx.destination);
  hpf.connect(delay);
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(delayMix);
  delayMix.connect(ctx.destination);
  hpf.connect(reverb);
  reverb.connect(reverbMix);
  reverbMix.connect(ctx.destination);

  deck.filterNode = filter;
  deck.hpfNode = hpf;
  deck.pannerNode = panner;
  deck.delayNode = delay;
  deck.delayMixNode = delayMix;
  deck.reverbMixNode = reverbMix;
  deck.dryNode = dry;
  return deck;
}

// Импульс реверберации: стерео-шум с экспоненциальным затуханием.
let _reverbImpulse = null;
function makeReverbImpulse(ctx, seconds) {
  if (_reverbImpulse && _reverbImpulse.ctx === ctx) return _reverbImpulse.buffer;
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    }
  }
  _reverbImpulse = { ctx, buffer: buf };
  return buf;
}

// Bass swap: координированный переезд баса от уходящей деки к новой.
// Первую половину наложения низ держит уходящая (у новой фильтрован верх),
// к концу бас «переезжает»: у A низ плавно срезается, у B — открывается.
function bassSwap(fromId, toId, durationMs) {
  const from = deckChain(fromId);
  const to = deckChain(toId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const d = durationMs / 1000;

  // Уходящая: низ уходит в первую половину.
  from.hpfNode.frequency.cancelScheduledValues(now);
  from.hpfNode.frequency.setValueAtTime(20, now);
  from.hpfNode.frequency.exponentialRampToValueAtTime(180, now + d * 0.5);
  from.hpfNode.frequency.setValueAtTime(180, now + d);

  // Новая: сначала только верх (низ от A), бас открывается во второй половине.
  to.filterNode.frequency.cancelScheduledValues(now);
  to.filterNode.frequency.setValueAtTime(700, now);      // старт: верх и середина
  to.filterNode.frequency.setValueAtTime(700, now + d * 0.45); // держим
  to.filterNode.frequency.exponentialRampToValueAtTime(22050, now + d * 0.75); // бас въехал
}

// Восстановление низа новой деки после наложения (на случай отмены).
function restoreIncomingBass(deckId) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  deck.filterNode.frequency.cancelScheduledValues(now);
  deck.filterNode.frequency.setValueAtTime(22050, now);
}

// ---------- Эффекты сведения ----------

// Синхронизация с треком: если у трека указан BPM, качки фильтра лягут
// ровно в долю — звучит музыкально, а не «сверху».
function beatInterval(track) {
  const bpm = Number(track && track.bpm);
  if (Number.isFinite(bpm) && bpm >= 60 && bpm <= 200) return 60000 / bpm;
  return 500; // без BPM — качок каждые полсекунды (120 BPM)
}

// 1. Раскачка баса: качки по долям такта, глубокий финальный провал.
function pumpBass(deckId, durationMs) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const f = deck.filterNode.frequency;
  f.cancelScheduledValues(now);
  f.setValueAtTime(22050, now);

  const beat = beatInterval(decks[deckId].track);
  const totalBeats = Math.floor(durationMs / beat);
  // Каждый чётный такт — провал, нечётный — подъём; глубина растёт к концу.
  for (let i = 1; i <= totalBeats; i++) {
    const t = now + (beat * i) / 1000;
    const depth = 22050 - (20000 * (i / totalBeats)); // всё ниже к финалу
    const target = i % 2 === 0 ? Math.max(120, depth * 0.2) : Math.max(2000, depth);
    f.exponentialRampToValueAtTime(Math.min(20000, target), t);
  }
  // Финальный провал в самый момент перехода.
  f.setValueAtTime(100, now + durationMs / 1000);
}

// 2. Стерео-качели: синхронно с басом, амплитуда растёт.
function pumpPan(deckId, durationMs) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const p = deck.pannerNode.pan;
  p.cancelScheduledValues(now);
  p.setValueAtTime(0, now);

  const beat = beatInterval(decks[deckId].track);
  const totalBeats = Math.floor(durationMs / beat);
  for (let i = 1; i <= totalBeats; i++) {
    const t = now + (beat * i) / 1000;
    const side = (i % 2 === 0 ? -1 : 1) * Math.min(1, 0.4 + i / totalBeats * 0.6);
    p.linearRampToValueAtTime(side, t);
  }
  p.setValueAtTime(0, now + durationMs / 1000);
}

// 3. Гейт-ритм: громкость пульсирует долю через долю (барабанная сброска).
function pumpWobble(deckId, durationMs) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const g = deck.dryNode.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(1, now);

  const beat = beatInterval(decks[deckId].track);
  const totalBeats = Math.floor(durationMs / beat);
  for (let i = 0; i < totalBeats; i++) {
    const t = now + (beat * i) / 1000;
    const half = (beat / 2) / 1000;
    if (i % 2 === 0) {
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(0.55, t + half); // «чух» между долями
      g.setValueAtTime(1, t + half);
    }
  }
}

// 4. Финал раскачки — мягкое усиление «давления» (громкость чуть растёт),
// без изменения скорости: переход звучит как наращивание энергии, а не
// «убегание» трека.
function pumpFinale(deckId, durationMs) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const g = deck.dryNode.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value || 1, now);
  // Плавный подъём громкости на 15% к моменту перехода.
  g.linearRampToValueAtTime(1.15, now + durationMs / 1000);
  // Возвращаем к 1 при старте наложения — startMix нормализует.
  g.setValueAtTime(1, now + durationMs / 1000 + 0.05);
}

// 6. Эхо-хвост: громкие затухающие повторы уходящего трека.
function echoTail(deckId) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  // Длина повтора эха тоже ложится в такт трека.
  const beat = beatInterval(decks[deckId].track);
  deck.delayNode.delayTime.setTargetAtTime(beat / 1000, now, 0.05);
  const mix = deck.delayMixNode.gain;
  mix.cancelScheduledValues(now);
  mix.setValueAtTime(0.55, now);
  mix.exponentialRampToValueAtTime(0.001, now + 1.8);
  mix.setValueAtTime(0, now + 1.9);
}

// Reverb-хвост: «пространство» после ухода трека (звук уходит в зал).
function reverbTail(deckId) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const mix = deck.reverbMixNode.gain;
  mix.cancelScheduledValues(now);
  mix.setValueAtTime(0.5, now);
  mix.exponentialRampToValueAtTime(0.01, now + 2.2);
  mix.setValueAtTime(0, now + 2.3);
}

function restoreDeckSound(deckId) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  deck.filterNode.frequency.cancelScheduledValues(now);
  deck.filterNode.frequency.setValueAtTime(22050, now);
  deck.filterNode.Q.cancelScheduledValues(now);
  deck.filterNode.Q.setValueAtTime(1, now);
  deck.hpfNode.frequency.cancelScheduledValues(now);
  deck.hpfNode.frequency.setValueAtTime(20, now);
  deck.dryNode.gain.cancelScheduledValues(now);
  deck.dryNode.gain.setValueAtTime(1, now);
  deck.pannerNode.pan.cancelScheduledValues(now);
  deck.pannerNode.pan.setValueAtTime(0, now);
  deck.reverbMixNode.gain.cancelScheduledValues(now);
  deck.reverbMixNode.gain.setValueAtTime(0, now);
  decks[deckId].audio.playbackRate = 1;
}

// ---------- Воспроизведение ----------

function togglePlay() {
  if (isPlaying) {
    // Пауза: останавливаем обе деки (при наложении звучат две).
    if (mixing) cancelMix();
    for (const id of ['A', 'B']) decks[id].audio.pause();
    isPlaying = false;
    updatePlayButton();
    els.status.textContent = 'Пауза';
    els.status.classList.remove('live');
  } else {
    // Автоподхват: активная пуста/отыграла → 1-й из очереди, 2-й → свободная.
    autoRefillDecks();
    const deck = decks[active];
    if (!deck.track) {
      els.status.textContent = 'Добавьте треки в очередь';
      return;
    }
    ensureCtx();
    playDeck(active);
    isPlaying = true;
    if (!partyStart) partyStart = Date.now(); // часы вечеринки стартуют
    updatePlayButton();
    els.status.textContent = 'Играет: ' + (deck.track.title || '');
    els.status.classList.add('live');
  }
  onSettingsChanged();
}

// Запуск деки с гарантией: play() сразу после смены src может не начаться
// (файл ещё грузится, canplay мог уже пройти до подписки) — и трек молчит
// вечно. Поэтому: повторные попытки play с проверкой, до 12 раз (6 сек).
// Как только файл загрузился — попытка succeeds и трек играет.
function playDeck(deckId) {
  const deck = decks[deckId];
  const audio = deck.audio;

  let attempts = 0;
  const tryPlay = () => {
    if (attempts === 0) {
      els.status.textContent = 'Загрузка: ' + (deck.track ? deck.track.title : '') + '…';
    }
    attempts++;
    // load() перезапускает загрузку файла, если она застопорилась.
    if (audio.readyState === 0) audio.load();
    const p = audio.play();
    if (p && p.catch) p.catch(() => { /* не готов — повторим через 500 мс */ });

    setTimeout(() => {
      if (!isPlaying || mixing) return;   // пауза/сведение — хватит
      if (!deck.track) return;            // деку разгрузили
      if (!audio.paused) {                // играет — цель достигнута
        els.status.textContent = 'Играет: ' + (deck.track.title || '');
        return;
      }
      if (attempts < 12) tryPlay();
      else {
        els.status.textContent = 'Не удалось воспроизвести: ' + (deck.track.title || '');
        isPlaying = false;
        updatePlayButton();
      }
    }, 500);
  };

  tryPlay();
}

// Полный стоп: раскачка/наложение отменяются, обе деки в начало,
// состояние сбрасывается. Очередь и треки на деках остаются — «Играть»
// продолжит с того же места вечера.
function stopAll() {
  if (mixing) cancelMix();
  while (mixTimers.length) clearTimeout(mixTimers.pop());
  pumping = false;
  els.mixNow.disabled = false;
  for (const id of ['A', 'B']) {
    const deck = decks[id];
    deck.audio.pause();
    deck.audio.currentTime = 0;
  }
  isPlaying = false;
  updatePlayButton();
  els.status.textContent = 'Стоп';
  els.status.classList.remove('live');
  updateDeckPanels();
  onSettingsChanged();
}

function updatePlayButton() {
  els.play.innerHTML = isPlaying
    ? '<svg class="svg-icon"><use href="#i-pause"></use></svg>Пауза'
    : '<svg class="svg-icon"><use href="#i-play"></use></svg>Играть';
}

function skipToNext() {
  if (mixing || pumping) return;
  const current = decks[active];
  if (!current.track) return;

  const standby = active === 'A' ? 'B' : 'A';
  const standbyDeck = decks[standby];

  // Если на свободной деке уже стоит трек — он и есть следующий: просто
  // перекидываем на него (из очереди ничего не берём, ничего не теряем).
  if (standbyDeck.track) {
    current.audio.pause();
    current.audio.currentTime = 0;
    active = standby;
    if (isPlaying) {
      const entry = entryFor(active);
      if (entry) standbyDeck.audio.currentTime = entry;
      playDeck(active);
      softStart(active, 800);
    }
    updateDeckPanels();
    onSettingsChanged();
    return;
  }

  // Свободная дека пуста — берём следующий из очереди.
  const next = nextTrackFromQueue();
  if (!next) {
    current.audio.pause();
    isPlaying = false;
    updatePlayButton();
    els.status.textContent = 'Треки закончились';
    els.status.classList.remove('live');
    renderQueue();
    onSettingsChanged();
    return;
  }

  loadDeck(standby, next);
  standbyDeck.audio.volume = deckBaseVolume(standby);
  current.audio.pause();
  current.audio.currentTime = 0;
  active = standby;
  if (isPlaying) {
    // Пропуск: новый трек стартует с припева, как при сведении.
    const entry = entryFor(active);
    if (entry) standbyDeck.audio.currentTime = entry;
    playDeck(active);
    softStart(active, 800);
  }
  renderQueue();
  updateDeckPanels();
  onSettingsChanged();
}

// Ставит на свободную деку следующий трек из очереди (тихо, на паузу).
function prepareStandbyDeck() {
  const standby = active === 'A' ? 'B' : 'A';
  if (decks[standby].track) return;
  const next = nextTrackFromQueue();
  if (!next) return;
  loadDeck(standby, next);
  decks[standby].audio.volume = 0;
  renderQueue();
  updateDeckPanels();
}

// ---------- Сведение по кнопке ----------
// Секунда вступления входящей деки: «Старт с» (только B) → chorusStart →
// автоприпев из анализа → выравнивание по фразе → треть трека.
function entryFor(deckId) {
  if (deckId === 'B') {
    const manual = settings.startB;
    if (manual !== '' && manual !== undefined && manual !== null) {
      const n = Number(manual);
      if (Number.isFinite(n) && n >= 0) return n;
    }
  }
  const track = decks[deckId].track;
  if (!track) return null;

  const chorus = Number(track.chorusStart);
  if (Number.isFinite(chorus) && chorus > 0) return chorus;

  // Автоприпев из анализа (DJAnalysis, кэш localStorage).
  const an = track.analysis;
  if (an && Number.isFinite(an.chorusStart) && an.chorusStart > 0) {
    return alignToBeat(an.chorusStart, track);
  }

  // Запускаем анализ на будущее (не блокирует переход).
  warmupTrack(track);

  // Пока анализа нет: треть трека, выровненная по началу такта.
  const duration = decks[deckId].audio.duration;
  if (Number.isFinite(duration) && duration > 40) {
    return alignToBeat(Math.floor(duration / 3), track);
  }
  return null;
}

// Округление секунды к началу такта по BPM (согласование музыкальных фраз).
function alignToBeat(sec, track) {
  const bpm = effectiveBpm(track);
  if (!bpm) return Math.round(sec);
  const bar = (60 / bpm) * 4; // 4 доли в такте
  return Math.round(sec / bar) * bar;
}

// Эффективный BPM: ручной (манифест) → анализ → 0.
function effectiveBpm(track) {
  if (!track) return 0;
  const m = Number(track.bpm);
  if (Number.isFinite(m) && m > 0) return m;
  const an = track.analysis;
  if (an && Number.isFinite(an.bpm) && an.bpm > 0) return an.bpm;
  return 0;
}

// Запуск фонового анализа трека (BPM + припев + волна) без блокировки.
function warmupTrack(track) {
  if (!track || track.analysis || track._analyzing || !window.DJAnalysis) return;
  if (!track.uploaded && !track.file) return;
  track._analyzing = true;
  const src = track.uploaded ? track.file : encodeURI('music/' + track.file);
  const id = track.uploaded ? 'blob:' + track.title : track.file;
  window.DJAnalysis.analyze(src, id, (p) => {
    if (onAnalysisProgress) onAnalysisProgress(track, p);
  }).then((res) => {
    track.analysis = res;
    // Если у трека не задан ручной BPM — покажем найденный.
    if (!Number(track.bpm) && res.bpm) {
      track.bpm = res.bpm;
      if (decks.A.track === track) loadDeck('A', track);
      if (decks.B.track === track) loadDeck('B', track);
    }
    console.log('Анализ «' + track.title + '»: BPM ' + res.bpm + ', припев ~' + fmt(res.chorusStart));
    if (onAnalysisProgress) onAnalysisProgress(track, 1);
  }).catch((e) => {
    console.warn('Анализ не удался («' + track.title + '»):', e.message);
  });
}

// Прогресс анализа (подключается библиотекой для индикатора).
let onAnalysisProgress = null;

// «Свести сейчас»: раскачка деки A (pumpA секунд), затем переход.
// 1) Раскачка: бас по долям BPM + стерео-качели + гейт-ритм, в финале —
//    мягкое нарастание давления (скорость не трогаем).
// 2) Переход: B вступает мягко (2 с, верх над басом A), наложение, обрыв
//    уходящей с эхо-хвостом.
// Все таймеры раскачки складываются в mixTimers: пауза посреди раскачки
// отменяет их (раньше startMix «оживал» после паузы и рушил состояние).
function mixNow() {
  if (mixing || pumping) return;
  if (!isPlaying || !decks[active].track) {
    els.status.textContent = 'Сначала запустите трек';
    return;
  }
  const from = active;
  const to = from === 'A' ? 'B' : 'A';

  // На уходящей деке должен быть готов следующий трек.
  if (!decks[to].track) {
    prepareStandbyDeck();
    if (!decks[to].track) {
      els.status.textContent = 'Поставьте трек на деку ' + to;
      return;
    }
  }

  const pumpMs = Math.max(1, settings.pumpA || 4) * 1000;
  pumping = true;
  els.status.textContent = `Раскачка: ${Math.round(pumpMs / 1000)} с…`;
  // Кнопка «Свести сейчас» гаснет на время раскачки — двойной запуск
  // невозможен и видно, что процесс идёт.
  els.mixNow.disabled = true;

  // Основная фаза: бас по долям BPM, стерео-качели, гейт-ритм — одновременно.
  pumpBass(from, pumpMs);
  pumpPan(from, pumpMs);
  pumpWobble(from, pumpMs);

  // Финальная фаза: мягкое нарастание давления (без изменения скорости).
  const finaleMs = Math.min(1200, pumpMs * 0.3);
  mixTimers.push(setTimeout(() => {
    if (!isPlaying || !pumping) return;
    pumpFinale(from, finaleMs);
  }, pumpMs - finaleMs));

  mixTimers.push(setTimeout(() => {
    pumping = false;
    els.mixNow.disabled = false;
    if (!isPlaying) { restoreDeckSound(from); return; }
    decks[from].audio.playbackRate = 1;
    startMix(from, to);
  }, pumpMs));
}

// Собственно переход: СНАЧАЛА ждём готовности B и врубаем её, ПОТОМ
// начинается наложение (A уходит mixOverlay секунд, финал — бэспин с эхом).
function startMix(from, to) {
  mixing = true;
  const fromDeck = decks[from];
  const toDeck = decks[to];
  const fromAudio = fromDeck.audio;
  const toAudio = toDeck.audio;
  const toTrack = toDeck.track;

  els.status.textContent = 'Переход: «' + (toTrack ? toTrack.title : '') + '»';
  fromDeck.panel.classList.add('deck--fading');
  toDeck.panel.classList.remove('deck--standby');

  // Период наложения — согласован с музыкальными фразами (кратно такту).
  let durationMs = Math.max(2, settings.mixOverlay) * 1000;
  const bpmFrom = effectiveBpm(fromDeck.track);
  if (bpmFrom) {
    const barMs = (60 / bpmFrom) * 4 * 1000;
    durationMs = Math.round(durationMs / barMs) * barMs;
  }

  // ---- Синхронизация темпа: B подгоняется под A ----
  const bpmFrom_ = effectiveBpm(fromDeck.track);
  const bpmTo = effectiveBpm(toTrack);
  if (settings.autoSync && bpmFrom_ > 0 && bpmTo > 0 && Math.abs(bpmFrom_ - bpmTo) / bpmFrom_ < 0.12) {
    // Разница меньше 12% — питч-подгонка честна по звуку.
    toAudio.playbackRate = bpmFrom_ / bpmTo;
    console.log('BPM sync: ' + bpmTo + ' → ' + (bpmTo * toAudio.playbackRate).toFixed(1) + ' (rate ' + toAudio.playbackRate.toFixed(3) + ')');
  }

  // ---- Координированный bass swap + фильтр-вход B ----
  bassSwap(from, to, durationMs);

  const beginOverlay = () => {
    // Вступление B: с припева, выровненное по фразе.
    let entry = entryFor(to);
    if (entry && bpmFrom_) {
      // Если включён автосинк и темпы разные, точка припева B масштабируется
      // под новый темп (фразы B звучат в темпе A).
      const bpmToReal = bpmTo > 0 ? bpmTo : bpmFrom_;
      if (settings.autoSync && bpmFrom_ !== bpmToReal && bpmToReal > 0) {
        entry = entry * (bpmToReal / bpmFrom_);
      }
    }
    if (entry) toAudio.currentTime = Math.max(0, entry);
    toAudio.volume = 0;
    const playPromise = toAudio.play();
    if (playPromise && playPromise.catch) {
      playPromise.catch(() => els.status.textContent = 'Браузер не дал запустить деку B — нажмите Играть');
    }
    // Мягкий вход: 2.5 с нарастание, панорамный заход, верх без низа
    // (низ держит A, потом бас переезжает — уже в bassSwap).
    softStart(to, 2500);
    pumpEntryB(to);

    // ---- Наложение: A уходит, в конце echo+reverb, backspin по ситуации ----
    const fromStart = fromAudio.volume;
    const startedAt = performance.now();

    // Хвост: echo+reverb последних 1.5 с наложения (если хватает длительности).
    const tailMs = Math.min(1500, durationMs / 3);
    const tailAt = Math.max(0, durationMs - tailMs);
    let tailStarted = false;
    // Backspin (короткий откат скорости) — только если у A ещё есть запас
    // звука больше 2 с после конца наложения (иначе просто затихание+эхо).
    const remainingAfter = (fromAudio.duration || 0) - fromAudio.currentTime - durationMs / 1000;
    const doBackspin = remainingAfter > 2;
    const spinMs = doBackspin ? 700 : 0;
    const spinAt = Math.max(0, durationMs - (spinMs || tailMs));
    let spinStarted = false;

    const step = () => {
      const now = performance.now();
      const t = Math.min(1, (now - startedAt) / durationMs);
      // Плавное экспоненциальное затухание A (музыкальное, не резкое).
      const eased = Math.pow(t, 1.6);
      fromAudio.volume = fromStart * (1 - eased);

      if (!tailStarted && now - startedAt >= tailAt) {
        tailStarted = true;
        echoTail(from);          // затухающее эхо в такт
        reverbTail(from);        // «пространство»
      }

      if (!spinStarted && now - startedAt >= spinAt) {
        spinStarted = true;
        if (doBackspin) {
          const s0 = performance.now();
          const spin = () => {
            const st = Math.min(1, (performance.now() - s0) / spinMs);
            fromAudio.playbackRate = Math.max(0.2, 1 - st * 0.8);
            fromAudio.volume = fromStart * 0.3 * (1 - st);
            if (st < 1) mixRafId = requestAnimationFrame(spin);
            else finishMix(from, to);
          };
          mixRafId = requestAnimationFrame(spin);
          return;
        }
        // Без backspin: короткое досветое затухание.
        const s0 = performance.now();
        const fade = () => {
          const st = Math.min(1, (performance.now() - s0) / (tailMs || 300));
          fromAudio.volume = fromStart * 0.3 * (1 - st);
          if (st < 1) mixRafId = requestAnimationFrame(fade);
          else finishMix(from, to);
        };
        mixRafId = requestAnimationFrame(fade);
        return;
      }

      if (t < 1) {
        mixRafId = requestAnimationFrame(step);
      } else if (!spinStarted) {
        finishMix(from, to);
      }
    };
    mixRafId = requestAnimationFrame(step);
  };

  // Ждём готовности файла B (максимум 3 с) — иначе старт с начала.
  if (toAudio.readyState >= 3) {
    beginOverlay();
  } else {
    let done = false;
    const go = () => { if (!done) { done = true; beginOverlay(); } };
    toAudio.addEventListener('canplay', go, { once: true });
    setTimeout(go, 3000);
  }
}
// искажений — трек звучит сразу чисто и громко.
function pumpEntryB(deckId) {
  const deck = deckChain(deckId);
  const ctx = ensureCtx();
  const now = ctx.currentTime;
  const p = deck.pannerNode.pan;
  p.cancelScheduledValues(now);
  p.setValueAtTime(-0.6, now);          // лёгкий заход слева
  p.linearRampToValueAtTime(0, now + 0.8); // в центр — и дальше чисто
}

function finishMix(from, to) {
  const fromDeck = decks[from];
  const toDeck = decks[to];
  const fromAudio = fromDeck.audio;

  echoTail(from);
  fromAudio.pause();
  fromAudio.currentTime = 0;
  fromAudio.volume = deckBaseVolume(from);
  restoreDeckSound(from);
  // Входящей деке возвращаем полный спектр (bassSwap держал низ закрытым
  // во время наложения — теперь она главная, бас должен звучать целиком).
  restoreIncomingBass(to);
  restoreDeckSound(to);
  fromDeck.track = null;
  fromDeck.trackEl.textContent = 'ждёт трек';
  fromDeck.metaEl.textContent = '';
  updateDeckBar(from, 0, 0);
  fromDeck.panel.classList.remove('deck--fading');
  toDeck.panel.classList.remove('deck--fading');

  active = to;
  mixing = false;
  els.status.textContent = 'Играет: ' + (toDeck.track ? toDeck.track.title : '');
  updateDeckPanels();
  // Готовим свободную деку следующим треком из очереди.
  prepareStandbyDeck();
  onSettingsChanged();
}

// Идентификатор активной анимации наложения — чтобы пауза могла её убить.
let mixRafId = 0;

// Пауза посреди сведения: убиваем анимацию, останавливаем обе деки,
// восстанавливаем звук и скорость уходящей деки.
function cancelMix() {
  if (!mixing) return;
  const from = active;
  const to = from === 'A' ? 'B' : 'A';
  const fromAudio = decks[from].audio;
  const toAudio = decks[to].audio;
  mixing = false;
  pumping = false;
  els.mixNow.disabled = false;
  // Отменяем ВСЕ таймеры раскачки: иначе startMix «оживал» бы после паузы.
  while (mixTimers.length) clearTimeout(mixTimers.pop());
  cancelAnimationFrame(mixRafId);
  fromAudio.pause();
  toAudio.pause();
  fromAudio.playbackRate = 1;
  fromAudio.volume = deckBaseVolume(from);
  toAudio.volume = 0;
  restoreDeckSound(from);
  restoreIncomingBass(to);
  restoreDeckSound(to);
  decks[to].panel.classList.remove('deck--fading');
  els.status.textContent = 'Сведение прервано';
}

function updateDeckPanels() {
  for (const id of ['A', 'B']) {
    const d = decks[id];
    d.panel.classList.toggle('deck--active', id === active && isPlaying);
    d.panel.classList.toggle('deck--standby', id !== active && !mixing);
  }
}

// ---------- Полосы времени и перемотка ----------

// Тик-страховка: обновляет полосы, VU-метры, индикаторы A↔B, часы —
// и ловит момент, когда активная дека отыграла, а автоподхват по событию
// ended не сработал (такое бывает после сведения из-за playbackRate).
function tick() {
  // Полосы времени и волны.
  for (const id of ['A', 'B']) {
    const deck = decks[id];
    if (!deck.track) continue;
    updateDeckBar(id, deck.audio.currentTime || 0, deck.audio.duration || 0);
    updateVu(id);
    updateWavePosition(id);
  }

  // Готовность деки B к сведению (для индикатора в микшере).
  if (els.crossB) {
    const bReady = decks.B.track && decks.B.audio.readyState >= 3;
    els.crossB.title = bReady ? 'Дека B готова' : 'Дека B загружается…';
  }

  // Индикатор активной деки в микшере (A ↔ B).
  if (els.crossA && els.crossB) {
    els.crossA.classList.toggle('a-on', active === 'A' && isPlaying);
    els.crossB.classList.toggle('b-on', active === 'B' && isPlaying);
  }

  // Часы вечеринки.
  if (els.partyClock) {
    if (isPlaying && partyStart) {
      els.partyClock.textContent = 'Время вечеринки: ' + fmtParty((Date.now() - partyStart) / 1000);
    } else if (!isPlaying && !partyStart) {
      els.partyClock.textContent = '00:00';
    }
  }

  // Страховка вечера: активная дека отыграла, мы не в сведении/раскачке,
  // «Играть» активно — подхватываем очередь. Раз в тик (500 мс).
  // ВАЖНО: во время раскачки/наложения (pumping/mixing) автоподхват запрещён —
  // иначе конец уходящего трека посреди перехода ломает сведение
  // («иногда переход происходит в конце трека» — был именно этот баг).
  if (!isPlaying || mixing || pumping) return;
  const deck = decks[active];
  if (!deck.track || !deck.audio.duration) return;
  const atEnd = deck.audio.currentTime >= deck.audio.duration - 0.3;
  if (atEnd) {
    if (autoRefillDecks()) {
      const nd = decks[active];
      playDeck(active);
      softStart(active, 600);
      els.status.textContent = 'Играет: ' + (nd.track.title || '');
    } else {
      // Очередь пуста и свободная дека пуста: честно останавливаемся.
      for (const id2 of ['A', 'B']) decks[id2].audio.pause();
      isPlaying = false;
      updatePlayButton();
      els.status.textContent = 'Треки закончились — очередь пуста';
      els.status.classList.remove('live');
      onSettingsChanged();
    }
  }
}

// VU-метр: зажигаем полоски по позиции трека и громкости (визуальная
// оценка активности — точный пик-детектор дал бы мигание, здесь пульс).
function updateVu(deckId) {
  const deck = decks[deckId];
  const vu = deck.vuEl;
  if (!vu || vu.children.length === 0) return;
  const audio = deck.audio;
  let level = 0;
  if (deck.track && !audio.paused && audio.duration > 0) {
    // Базовый уровень = громкость деки; пульс от позиции трека (условный ритм).
    const vol = audio.volume;
    const beatPhase = (audio.currentTime * 2) % 1; // 2 Гц пульс
    level = vol * (0.7 + 0.3 * Math.sin(beatPhase * Math.PI));
  }
  const lit = Math.round(level * VU_BARS);
  for (let i = 0; i < VU_BARS; i++) {
    const bar = vu.children[i];
    bar.classList.toggle('on', i < lit && !bar.classList.contains('hot'));
    bar.classList.toggle('hot', i < lit && bar.classList.contains('hot'));
  }
}

function updateDeckBar(deckId, current, duration) {
  const deck = decks[deckId];
  const pct = duration > 0 ? (current / duration) * 100 : 0;
  deck.barEl.style.width = pct + '%';
  deck.timeEl.textContent = `${fmt(current)} / ${fmt(duration)}`;
}

function fmt(sec) {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Перемотка: зажали полосу — трек на паузе; отпустили — продолжает с места.
function bindSeek() {
  for (const id of ['A', 'B']) {
    const deck = decks[id];
    const bar = deck.panel.querySelector('.deck__timebar');

    const ratioFromEvent = (e) => {
      const rect = bar.getBoundingClientRect();
      return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    };

    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !deck.track || mixing) return;
      const audio = deck.audio;
      const duration = audio.duration;
      if (!duration || !Number.isFinite(duration)) return;
      try { bar.setPointerCapture(e.pointerId); } catch { /* не критично */ }

      const wasPlaying = !audio.paused;
      if (wasPlaying) audio.pause(); // скрабирование всегда на паузе

      const move = (ev) => {
        audio.currentTime = ratioFromEvent(ev) * duration;
        updateDeckBar(id, audio.currentTime, duration);
      };
      const up = (ev) => {
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', up);
        bar.removeEventListener('pointercancel', up);
        audio.currentTime = ratioFromEvent(ev) * duration;
        updateDeckBar(id, audio.currentTime, duration);
        if (wasPlaying && isPlaying) audio.play();
      };

      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', up);
      bar.addEventListener('pointercancel', up);
      e.preventDefault();
    });
  }
}

})();
