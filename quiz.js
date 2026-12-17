// quiz.js — логика викторины (GitHub Pages + Google Apps Script, JSONP).
// Сайт и приёмник результатов работают 24/7 без компьютера владельца.
'use strict';

// ---------- утилиты ----------
const $ = (id) => document.getElementById(id);

const TIME_BY_TYPE = {
  TERM: 30, WORD: 30,
  THREE: 45, ALL: 45, TWO: 45, SEQ: 45,
  NUM: 60,
  MATCH: 75, GAPS: 75,
};

const HINTS = {
  TERM: 'Одно слово или устойчивое словосочетание.',
  WORD: 'Слово или имя собственное.',
  SEQ: 'Цифры в правильном порядке, например: 2431.',
  THREE: 'Три цифры без пробелов, например: 123.',
  ALL: 'Цифры верных суждений без пробелов.',
  TWO: 'Две цифры без пробелов, например: 45.',
  MATCH: 'Формат: АБВ = 312 (или просто 312).',
  GAPS: 'Цифры слов по порядку пропусков.',
  NUM: 'Число.',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function normAnswer(s) {
  s = String(s).trim().toLowerCase().replace(/ё/g, 'е');
  s = s.replace(/[\s\u00a0]+/g, '');
  s = s.replace(/[.,;:!?()"«»„“”'`\-—–]/g, '');
  if (s.startsWith('абв=')) s = s.slice(4);
  return s;
}

const normId = (s) => String(s).trim().toLowerCase().replace(/ё/g, 'е')
  .replace(/\s+/g, ' ');

function lev(a, b) {
  const prev = [];
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] !== b[j - 1] ? 1 : 0));
    }
    for (let j = 0; j <= b.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

function checkAnswer(given, correct) {
  const g = normAnswer(given), c = normAnswer(correct);
  if (!g) return false;
  if (g === c) return true;
  // чисто цифровой ответ — только точное совпадение: одна «опечатка» в цифрах
  // даёт другой ответ (экспертиза: 435 vs 432, 3 vs 4 показывали как «верный»)
  if (/^\d+$/.test(c) && /^\d+$/.test(g)) return false;
  const lim = Math.max(g.length, c.length) <= 12 ? 1 : 2;
  return g.length <= 40 && c.length <= 40 && lev(g, c) <= lim;
}

const timeFor = (t) => TIME_BY_TYPE[t.type] || 45;

function fmtTime(sec) {
  const m = Math.floor(sec / 60), s = sec % 60;
  return m + ':' + String(s).padStart(2, '0');
}

const fmtDate = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() +
    ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
};

// ---------- конфигурация и JSONP ----------
const CFG = window.QUIZ_CONFIG || { APP_URL: '', SECRET: '' };
const configured = () => CFG.APP_URL && !String(CFG.APP_URL).includes('ВСТАВЬТЕ');

let jsonpSeq = 0;

// JSONP: создаём <script src=APP_URL?callback=...>, Apps Script отвечает
// callback({...}); — единственный способ вызвать Apps Script со страницы
// GitHub Pages (у Apps Script нет CORS для fetch со сторонних доменов).
function jsonp(params, timeoutMs) {
  return new Promise((resolve) => {
    if (!configured()) { resolve({ ok: false, netfail: true, error: 'not configured' }); return; }
    const cb = 'quizCb' + (++jsonpSeq) + '_' + Date.now();
    const s = document.createElement('script');
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(tmo);
      if (s.parentNode) s.parentNode.removeChild(s);
      if (window[cb]) { try { delete window[cb]; } catch (e) { window[cb] = undefined; } }
      resolve(result);
    };
    const tmo = setTimeout(() => finish({ ok: false, netfail: true, error: 'timeout' }),
      timeoutMs || 20000);
    window[cb] = (j) => finish({ ok: !!(j && j.ok), status: j && j.status, body: j });
    s.src = CFG.APP_URL + '?callback=' + cb + '&';
    const q = params || {};
    for (const k of Object.keys(q)) {
      if (q[k] !== undefined && q[k] !== null) {
        s.src += encodeURIComponent(k) + '=' + encodeURIComponent(q[k]) + '&';
      }
    }
    s.onerror = () => finish({ ok: false, netfail: true, error: 'network' });
    document.head.appendChild(s);
  });
}

// ---------- локальное состояние браузера ----------
const LS_PROFILE = 'quizProfile';
const LS_DONE = 'quizDoneBlocks';
const LS_PENDING = 'quizPendingResult';

function loadJSON(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) { return fallback; }
}
const loadProfile = () => loadJSON(LS_PROFILE, null);
const saveProfile = (p) => localStorage.setItem(LS_PROFILE, JSON.stringify(p));
const loadDone = () => loadJSON(LS_DONE, {});
const saveDone = (m) => localStorage.setItem(LS_DONE, JSON.stringify(m));

// _pending: несохранённый результат (сеть/сервер недоступны) — предлагается повторить
function takePending() { return loadJSON(LS_PENDING, null); }
function putPending(r) { localStorage.setItem(LS_PENDING, JSON.stringify(r)); }
function clearPending() { localStorage.removeItem(LS_PENDING); }

// серверная блокировка: -> {ok, passed, score, time}
function serverPassed(fio, block) {
  return jsonp({ action: 'passed', fio: fio, block: block }, 15000)
    .then((res) => ((res.ok && res.body && res.body.ok) ? res.body
      : { ok: true, passed: false, netfail: res.netfail }));
}

function localPassedMap() {
  const done = loadDone();
  const map = {};
  for (const k of Object.keys(done)) map[k] = done[k];
  return map;
}

function markDone(row) {
  const done = loadDone();
  done[row.block] = { score: row.score, time: row.spent };
  saveDone(done);
}

// ---------- состояние ----------
const S = {
  profile: null,
  block: 0,
  idx: 0,
  score: 0,
  streak: 0,
  bestStreak: 0,
  startedAt: 0,
  deadline: 0,
  timerId: 0,
  answered: false,
};

// ---------- экраны ----------
const SCREENS = ['scr-form', 'scr-films', 'scr-quiz', 'scr-fb', 'scr-sending',
  'scr-result', 'scr-already', 'scr-setup'];

function show(id) {
  for (const s of SCREENS) $(s).classList.add('hidden');
  $(id).classList.remove('hidden');
  window.scrollTo(0, 0);
}

// ---------- рендер ----------
function profLine(p) {
  return [p.inst, p.group].filter(Boolean).join(', ');
}

function fio(p) {
  return [p.family, p.name, p.otchestvo].filter(Boolean).join(' ');
}

function renderFilms() {
  const local = localPassedMap();
  $('whoami').innerHTML =
    esc(S.profile.family + ' ' + [S.profile.name, S.profile.otchestvo].filter(Boolean).join(' ')) +
    '<br>' + esc(profLine(S.profile)) +
    '<br>Каждый блок доступен для одной попытки.';
  const box = $('film-list');
  box.innerHTML = '';
  FILMS.forEach((name, i) => {
    const b = i + 1;
    const a = document.createElement('button');
    a.className = 'film';
    if (local[b]) {
      a.classList.add('passed');
      a.textContent = b + '. ' + name + ' ';
      const badge = document.createElement('span');
      badge.className = 'badge done';
      badge.textContent = 'Пройден: ' + local[b].score + '/50 (' + local[b].time + ')';
      a.appendChild(badge);
      a.addEventListener('click', () => { FX.click(); renderAlready(b, local[b]); });
    } else {
      a.textContent = b + '. ' + name;
      a.addEventListener('click', () => {
        FX.click();
        serverPassed(fio(S.profile), b).then((j) => {
          if (j && j.passed) {
            // уже пройдено на другом устройстве / раньше
            const local2 = localPassedMap();
            local2[b] = { score: j.score, time: j.time };
            saveDone(local2);
            renderAlready(b, local2[b]);
          } else {
            startBlock(b);
          }
        }).catch(() => startBlock(b));
      });
    }
    box.appendChild(a);
  });
  // повторная отправка незавершённого результата
  const pending = takePending();
  const pb = $('btn-retry-send');
  if (pending) {
    pb.classList.remove('hidden');
    pb.textContent = 'Отправить результат блока ' + pending.block +
      ' (' + pending.score + '/50) на сервер';
  } else {
    pb.classList.add('hidden');
  }
}

function renderQuestion() {
  const t = BLOCKS[S.block - 1][S.idx];
  $('q-film').textContent = FILMS[S.block - 1];
  $('q-num').textContent = S.idx + 1;
  $('q-total').textContent = 50;
  $('q-type').textContent = t.type;
  $('q-score').textContent = 'Счёт: ' + S.score;
  $('q-text').textContent = t.q;
  $('q-hint').textContent = HINTS[t.type] || '';
  $('answer').value = '';
  $('btn-answer').disabled = false;
  show('scr-quiz');
  $('answer').focus();
}

// ---------- ход блока ----------
function startBlock(b) {
  S.block = b; S.idx = 0; S.score = 0; S.streak = 0; S.bestStreak = 0;
  S.startedAt = Date.now();
  FX.start();
  askQuestion();
}

function askQuestion() {
  S.answered = false;
  const t = BLOCKS[S.block - 1][S.idx];
  S.deadline = Date.now() + timeFor(t) * 1000;
  renderQuestion();
  startTimer(t);
}

function startTimer(t) {
  clearInterval(S.timerId);
  const total = timeFor(t);
  const ring = $('ring');
  const LEN = 326.7;
  let warned = {};
  const step = () => {
    const left = Math.max(0, (S.deadline - Date.now()) / 1000);
    ring.style.strokeDashoffset = String(LEN * (1 - left / total));
    $('t-sec').textContent = Math.ceil(left);
    const box = ring.closest('.timer-ring');
    box.classList.toggle('low', left < total * 0.25);
    const whole = Math.ceil(left);
    if (whole <= 5 && whole >= 1 && !warned[whole]) {
      warned[whole] = true;
      FX.tick();
    }
    if (left <= 0) {
      clearInterval(S.timerId);
      settle('', true);
    }
  };
  ring.style.strokeDashoffset = '0';
  step();
  S.timerId = setInterval(step, 100);
}

function stopTimer() { clearInterval(S.timerId); }

function settle(given, byTimeout) {
  if (S.answered) return;
  S.answered = true;
  stopTimer();
  const t = BLOCKS[S.block - 1][S.idx];
  let ok = checkAnswer(given, t.a);
  const timedOut = byTimeout && !String(given).trim();
  if (timedOut) {
    ok = false;
    given = '(время истекло)';
    FX.timeout();
  } else if (ok) {
    FX.correct();
  } else {
    FX.wrong();
  }
  if (ok) {
    S.score++;
    S.streak++;
    S.bestStreak = Math.max(S.bestStreak, S.streak);
  } else {
    S.streak = 0;
  }
  renderFeedback(t, given, ok, timedOut);
}

function renderFeedback(t, given, ok, timedOut) {
  $('fb-film').textContent = FILMS[S.block - 1];
  $('fb-icon').textContent = ok ? '✅' : (timedOut ? '⏰' : '❌');
  $('fb-verdict').textContent = ok ? 'Верно!' :
    (timedOut ? 'Время вышло!' : 'Неверно.');
  $('fb-q').textContent = t.q;
  const g = String(given).trim();
  $('fb-given').innerHTML = ok ? '' :
    'Ваш ответ: <span class="given-echo">' + esc(g || '(нет ответа)') + '</span>';
  $('fb-correct').textContent = t.a;
  const last = S.idx + 1 >= 50;
  $('btn-next').textContent = last ? 'Завершить блок' : 'Следующий вопрос';
  const card = document.querySelector('#scr-fb .card');
  card.classList.remove('fb-ok', 'fb-bad');
  void card.offsetWidth;
  card.classList.add(ok ? 'fb-ok' : 'fb-bad');
  show('scr-fb');
}

function nextQuestion() {
  S.idx++;
  if (S.idx >= 50) { finishBlock(); return; }
  askQuestion();
}

// ---------- завершение и отправка ----------
function buildRow() {
  const spentSec = Math.round((Date.now() - S.startedAt) / 1000);
  const spent = fmtTime(spentSec);
  return {
    family: S.profile.family,
    name: S.profile.name,
    otchestvo: S.profile.otchestvo || '',
    inst: S.profile.inst,
    group: S.profile.group,
    block: S.block,
    score: S.score,
    spentSec: spentSec,
    spent: spent,
    streak: S.bestStreak,
    date: fmtDate(new Date()),
  };
}

function finishBlock() {
  stopTimer();
  const row = buildRow();
  markDone(row);
  sendResult(row, 1);
}

function sendResult(row, attempt) {
  showSending(true);
  serverSend(row).then((res) => {
    if (res.ok && res.body && res.body.status === 'stored') {
      showSending(false);
      clearPending();
      $('send-retry').classList.add('hidden');
      renderResult(row, 'Ваш результат записан.');
    } else if (res.ok && res.body && res.body.status === 'already') {
      // запись уже есть (повтор/дубль после сбоя сети)
      showSending(false);
      clearPending();
      $('send-retry').classList.add('hidden');
      markDone(Object.assign({}, row, {
        score: res.body.score, spent: res.body.time,
      }));
      renderAlready(row.block, { score: res.body.score, time: res.body.time });
    } else if (res.netfail && attempt < 3) {
      // сеть недоступна — автоматический повтор
      setTimeout(() => sendResult(row, attempt + 1), 1500 * attempt);
    } else {
      showSending(false);
      putPending(row);
      renderResult(row, res.netfail
        ? 'Нет связи. Результат сохранён на этом устройстве — ' +
          'нажмите «Отправить ещё раз», когда связь появится.'
        : 'Не удалось записать результат. ' +
          'Нажмите «Отправить ещё раз» ниже.');
      $('send-retry').classList.remove('hidden');
    }
  }).catch(() => {
    // jsonp не реджектится; страховка на случай неожиданной ошибки
    showSending(false);
    putPending(row);
    renderResult(row, 'Не удалось записать результат. ' +
      'Нажмите «Отправить ещё раз» ниже.');
    $('send-retry').classList.remove('hidden');
  });
}

function serverSend(row) {
  return jsonp({
    action: 'result',
    secret: CFG.SECRET,
    fio: fio(S.profile),
    data: JSON.stringify(row),
  }, 25000);
}

function showSending(on) {
  if (on) show('scr-sending');
}

function renderResult(row, note) {
  $('res-film').textContent = FILMS[row.block - 1];
  $('res-who').innerHTML =
    esc(row.family + ' ' + [row.name, row.otchestvo].filter(Boolean).join(' ')) +
    '<br>' + esc([row.inst, row.group].filter(Boolean).join(', '));
  $('res-score').textContent = row.score + ' / 50';
  $('res-meta').innerHTML = 'Процент: ' +
    (Math.round(1000 * row.score / 50) / 10) + '% &middot; Время: ' +
    esc(row.spent) + ' &middot; Макс. верных подряд: ' + row.streak +
    (note ? '<br><b>' + esc(note) + '</b>' : '');
  show('scr-result');
  if (row.score >= 25) FX.confetti($('confetti'), 2.6);
  FX.finish();
}

function renderAlready(b, info) {
  $('al-film').textContent = FILMS[b - 1];
  $('al-score').textContent = info.score + ' / 50';
  $('al-time').textContent = 'Время прохождения: ' + info.time + '.';
  show('scr-already');
}

// ---------- события ----------
$('form-start').addEventListener('submit', (ev) => {
  ev.preventDefault();
  FX.unlock();
  const fd = new FormData(ev.target);
  const p = {
    family: String(fd.get('family') || '').trim(),
    name: String(fd.get('name') || '').trim(),
    otchestvo: String(fd.get('otchestvo') || '').trim(),
    inst: String(fd.get('inst') || '').trim(),
    group: String(fd.get('group') || '').trim(),
  };
  if (!p.family || !p.name || !p.inst || !p.group) return;
  S.profile = p;
  saveProfile(p);
  renderFilms();
  show('scr-films');
});

$('btn-change-user').addEventListener('click', () => {
  FX.click();
  localStorage.removeItem(LS_PROFILE);
  localStorage.removeItem(LS_DONE);
  S.profile = null;
  show('scr-form');
});

$('btn-answer').addEventListener('click', () => {
  if (S.answered) return;
  settle($('answer').value, false);
});

$('answer').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !S.answered) {
    ev.preventDefault();
    settle($('answer').value, false);
  }
});

$('btn-next').addEventListener('click', () => { FX.click(); nextQuestion(); });

$('btn-to-films').addEventListener('click', () => { FX.click(); renderFilms(); show('scr-films'); });
$('btn-al-back').addEventListener('click', () => { FX.click(); renderFilms(); show('scr-films'); });
$('btn-retry-send').addEventListener('click', () => {
  const pending = takePending();
  if (pending) {
    FX.click();
    $('send-retry').classList.add('hidden');
    sendResult(pending, 1);
  }
});
$('send-retry').addEventListener('click', () => {
  const pending = takePending();
  if (pending) sendResult(pending, 1);
});

$('btn-sound').addEventListener('click', () => {
  const on = FX.toggle();
  $('btn-sound').textContent = on ? '🔊' : '🔇';
  if (on) { FX.unlock(); FX.click(); }
});

// ---------- автostart ----------
(function init() {
  if (!FX.enabled) $('btn-sound').textContent = '🔇';
  if (!configured()) { show('scr-setup'); return; }
  const p = loadProfile();
  if (p && p.family && p.name && p.inst && p.group) {
    S.profile = p;
    renderFilms();
    show('scr-films');
  } else {
    show('scr-form');
  }
})();
