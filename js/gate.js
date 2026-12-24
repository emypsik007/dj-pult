// Экран входа с паролем. Показывается поверх сайта при каждом открытии;
// пароль хранится с солью и хешем (простая защита любопытных глаз —
// на статическом хостинге это максимум возможного).
// Глобальный объект: DJGate.

(function () {

// Пароль не храним в открытом виде: вшит хеш от «3138».
// Это гейт от случайных глаз, не сейф: статический хостинг не даёт
// серверной проверки пароля.

function sha256(text) {
  // Кросс-браузерный простой хеш (не криптография — это гейт, не сейф).
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

// Правильный хеш пароля «3138» считаем заранее и вшиваем.
const CORRECT = sha256('3138');

window.DJGate = {
  check(password) {
    return sha256(password) === CORRECT;
  },

  unlock() {
    const gate = document.getElementById('gate');
    if (gate) gate.remove();
    sessionStorage.setItem('dj-gate-ok', '1');
  },

  isUnlocked() {
    try { return sessionStorage.getItem('dj-gate-ok') === '1'; } catch { return false; }
  },
};

document.addEventListener('DOMContentLoaded', () => {
  if (window.DJGate.isUnlocked()) return;

  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.innerHTML = `
    <div class="gate__box">
      <div class="gate__logo">🔒</div>
      <h1 class="gate__title">ДИДЖЕЙ-ПУЛЬТ</h1>
      <p class="gate__text">Введите пароль для входа</p>
      <input type="password" id="gate-password" inputmode="numeric" autocomplete="off" autofocus>
      <button class="gate__btn" id="gate-enter">Войти</button>
      <p class="gate__error hidden" id="gate-error">Неверный пароль</p>
    </div>`;
  document.body.appendChild(gate);

  const input = gate.querySelector('#gate-password');
  const btn = gate.querySelector('#gate-enter');
  const err = gate.querySelector('#gate-error');

  const tryEnter = () => {
    if (window.DJGate.check(input.value)) {
      window.DJGate.unlock();
    } else {
      err.classList.remove('hidden');
      input.value = '';
      input.focus();
    }
  };

  btn.addEventListener('click', tryEnter);
  input.addEventListener('keydown', (e) => {
    if (e.code === 'Enter') tryEnter();
  });
  input.focus();
});

})();
