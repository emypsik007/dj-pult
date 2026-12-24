// Сохранение и загрузка настроек в localStorage.
// Глобальный объект: DJStorage.
// Код обёрнут в (function(){...})(), чтобы переменные не конфликтовали.

(function () {

window.DJStorage = {
  KEY: 'dj-console-settings',

  DEFAULTS: {
    volumeA: 90,
    volumeB: 90,
    mixOverlay: 8,     // сколько секунд треки играют вместе при переходе
    pumpA: 4,          // сколько секунд раскачивать деку A перед переходом
    startB: '',        // секунда старта деки B; пусто — с припева
    queue: [],
  },

  load() {
    try {
      const raw = localStorage.getItem(this.KEY);
      if (!raw) return { ...this.DEFAULTS };
      const saved = JSON.parse(raw);
      return { ...this.DEFAULTS, ...saved };
    } catch {
      return { ...this.DEFAULTS };
    }
  },

  save(settings) {
    try {
      localStorage.setItem(this.KEY, JSON.stringify(settings));
    } catch {
      // localStorage может быть недоступен (приватный режим) — просто игнорируем.
    }
  },
};

})();
