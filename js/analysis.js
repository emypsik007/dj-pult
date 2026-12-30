// Анализ треков: BPM, структура (припев), волновые пики.
// Всё офлайн: decodeAudioData → расчёт по сэмплам, без проигрывания.
// Результаты кэшируются в localStorage — трек анализируется один раз.
// Глобальный объект: DJAnalysis.

(function () {

const CACHE_KEY = 'dj-analysis-v2'; // v2: зона припева 20–75% (v1 выбирал аутро)
const windowSec = 1;          // окно анализа энергии: 1 секунда
const phraseBars = 8;         // музыкальная фраза: 8 тактов

let cache = loadCache();
const inflight = new Map();   // защита от двойного анализа

function loadCache() {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch { return {}; }
}

function saveCache() {
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* переполнение — не критично */ }
}

// ---------- Публичное API ----------

window.DJAnalysis = {
  // Полный анализ трека. src — URL/ blob-URL, id — стабильный ключ кэша.
  // onProgress(0..1) — прогресс. Возвращает { bpm, chorusStart, peaks[], duration }.
  async analyze(src, id, onProgress) {
    if (cache[id]) return cache[id];
    if (inflight.has(id)) return inflight.get(id);

    const job = (async () => {
      const buf = await loadBuffer(src, onProgress, 0.0, 0.5);
      const ctx = ensureCtx();
      const audio = await ctx.decodeAudioData(buf);
      if (onProgress) onProgress(0.55);

      const duration = audio.duration;
      const data = audio.getChannelData(0);
      const rate = audio.sampleRate;

      // Энергия по секундам.
      const energy = energyBySeconds(data, rate, duration);
      if (onProgress) onProgress(0.75);

      // BPM: автокорреляция энергий в диапазоне 70–180.
      const bpm = detectBpm(energy, windowSec);
      if (onProgress) onProgress(0.85);

      // Структура: сегменты по похожести энергии, припев = самый
      // повторяющийся энергичный сегмент после 15-й секунды.
      const chorusStart = detectChorus(energy, duration, bpm);
      if (onProgress) onProgress(0.95);

      // Пики волны (для отрисовки): ~160 точек.
      const peaks = wavePeaks(data, rate, 160);
      if (onProgress) onProgress(1);

      const result = { bpm: bpm || 0, chorusStart: chorusStart || 0, peaks, duration };
      cache[id] = result;
      saveCache();
      return result;
    })();

    inflight.set(id, job);
    try {
      return await job;
    } finally {
      inflight.delete(id);
    }
  },

  cached(id) {
    return cache[id] || null;
  },

  cachedCount() {
    return Object.keys(cache).length;
  },
};

// ---------- Внутренности ----------

let _ctx = null;
function ensureCtx() {
  if (!_ctx) _ctx = new (window.AudioContext || window.webkitAudioContext)();
  return _ctx;
}

async function loadBuffer(src, onProgress, pFrom, pTo) {
  const res = await fetch(src);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (onProgress && total > 0) {
      onProgress(pFrom + (pTo - pFrom) * Math.min(1, received / total));
    }
  }
  const parts = chunks.map((c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength));
  const out = new Uint8Array(received);
  let off = 0;
  for (const p of parts) { out.set(new Uint8Array(p), off); off += p.byteLength; }
  return out.buffer;
}

// Средняя энергия каждой секунды (RMS по каналу 0, шаг 8 сэмплов).
function energyBySeconds(data, rate, duration) {
  const secCount = Math.floor(duration);
  const energy = new Float32Array(secCount);
  const perSec = rate;
  for (let s = 0; s < secCount; s++) {
    let sum = 0, n = 0;
    const start = s * perSec;
    for (let i = start; i < start + perSec && i < data.length; i += 8) {
      sum += data[i] * data[i];
      n++;
    }
    energy[s] = n ? Math.sqrt(sum / n) : 0;
  }
  return energy;
}

// BPM через автокорреляцию энергий: ищем лаг с максимальным совпадением
// в диапазоне темпов 70–180 (лаг 0.33–0.86 с). Учитываем и половинки.
function detectBpm(energy, secPerSample) {
  const n = energy.length;
  if (n < 30) return 0;
  let bestLag = 0, bestScore = 0;
  const minLag = Math.floor(60 / 180 / secPerSample); // ≈0.33 с
  const maxLag = Math.ceil(60 / 70 / secPerSample);   // ≈0.86 с
  for (let lag = minLag; lag <= maxLag && lag < n / 3; lag++) {
    let score = 0;
    let count = 0;
    for (let i = 0; i + lag * 2 < n; i++) {
      score += energy[i] * energy[i + lag] + energy[i + lag] * energy[i + lag];
      count++;
    }
    if (count === 0) continue;
    score /= count;
    if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  if (!bestLag) return 0;
  let bpm = 60 / (bestLag * secPerSample);
  // Приводим к человеческому диапазону 90–150 (делим/умножаем вдвое).
  while (bpm < 90) bpm *= 2;
  while (bpm > 150) bpm /= 2;
  return Math.round(bpm);
}

// Припев: делим трек на фразы (8 тактов), для каждой фразы считаем
// «отпечаток» (средняя энергия + пик), ищем повторяющиеся фразы.
// ЗОНА ПОИСКА: от 20% до 75% длительности — припев живёт в середине трека.
// Финальные аккорды, аутро и fade-out не могут быть припевом: раньше
// анализ иногда «выбирал» громкий хвост почти в самом конце песни.
function detectChorus(energy, duration, bpm) {
  const secPerBar = bpm > 0 ? (60 / bpm) * 4 : 2;    // 4 доли в такте
  const phraseSec = secPerBar * phraseBars;           // ~16–20 с
  const phraseCount = Math.floor(duration / phraseSec);
  if (phraseCount < 2) return 0;

  // Отпечаток фразы: средняя энергия и её пик.
  const prints = [];
  for (let p = 0; p < phraseCount; p++) {
    const from = Math.floor(p * phraseSec);
    const to = Math.min(Math.floor((p + 1) * phraseSec), energy.length);
    let sum = 0, peak = 0, cnt = 0;
    for (let s = from; s < to; s++) { sum += energy[s]; if (energy[s] > peak) peak = energy[s]; cnt++; }
    prints.push(cnt ? { avg: sum / cnt, peak } : { avg: 0, peak: 0 });
  }

  // Похожесть фраз i и j: близость средней энергии и пика.
  const similar = (i, j) => {
    const a = prints[i], b = prints[j];
    if (!a || !b) return false;
    const dAvg = Math.abs(a.avg - b.avg) / Math.max(a.avg, b.avg, 0.0001);
    const dPeak = Math.abs(a.peak - b.peak) / Math.max(a.peak, b.peak, 0.0001);
    return dAvg < 0.18 && dPeak < 0.22;
  };

  // Вес повторяемости каждой фразы.
  const weights = prints.map((_, i) => {
    let w = 0;
    for (let j = 0; j < prints.length; j++) {
      if (i !== j && similar(i, j)) w++;
    }
    return w;
  });

  // Границы зоны поиска: от 20% до 75% длительности. Последняя фраза,
  // чей конец заходит дальше 85% трека, исключается (аутро/финал).
  const minSec = Math.max(15, duration * 0.2);
  const maxSec = duration * 0.75;
  const minIdx = Math.max(1, Math.floor(minSec / phraseSec));
  const maxIdx = Math.min(phraseCount - 1, Math.ceil(maxSec / phraseSec) - 1);
  if (maxIdx < minIdx) {
    // Трек короткий: ищем между 15-й секундой и серединой.
    const mid = Math.floor(phraseCount / 2);
    if (mid < minIdx) return 0;
    return Math.round(phraseIdxBest(minIdx, mid, prints, weights) * phraseSec);
  }

  const best = phraseIdxBest(minIdx, maxIdx, prints, weights);
  if (best < 0) return 0;
  return Math.round(best * phraseSec);
}

// Лучший индекс фразы в диапазоне [from..to] по весу повторяемости и энергии.
function phraseIdxBest(from, to, prints, weights) {
  let best = -1, bestScore = -1;
  for (let p = from; p <= to; p++) {
    const score = weights[p] * 2 + prints[p].avg; // повторяемость важнее энергии
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best;
}

// Пики волны: max амплитуда в каждом из `count` столбиков.
function wavePeaks(data, rate, count) {
  const block = Math.floor(data.length / count) || 1;
  const peaks = new Array(count);
  for (let i = 0; i < count; i++) {
    const start = i * block;
    let max = 0;
    for (let j = start; j < start + block && j < data.length; j += 16) {
      const v = Math.abs(data[j]);
      if (v > max) max = v;
    }
    peaks[i] = Math.round(max * 100) / 100;
  }
  return peaks;
}

})();
