// fx.js — звуки (Web Audio API), конфетти (canvas), вибрация.
'use strict';

const FX = (() => {
  let ctx = null;
  let enabled = localStorage.getItem('fxSound') !== '0';

  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function beep(freq, dur, type, vol, delay) {
    if (!enabled) return;
    try {
      const c = ac();
      const t0 = c.currentTime + (delay || 0);
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.15, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g); g.connect(c.destination);
      o.start(t0); o.stop(t0 + dur + 0.05);
    } catch (e) { /* звук не критичен */ }
  }

  function vibrate(pattern) {
    if (enabled && navigator.vibrate) navigator.vibrate(pattern);
  }

  const api = {
    get enabled() { return enabled; },
    toggle() {
      enabled = !enabled;
      localStorage.setItem('fxSound', enabled ? '1' : '0');
      return enabled;
    },
    unlock() { if (enabled) { try { ac(); } catch (e) {} } },

    click()    { beep(660, 0.07, 'sine', 0.08); },
    start()    { beep(392, 0.12, 'sine', 0.12); beep(523, 0.14, 'sine', 0.12, 0.10); beep(659, 0.2, 'sine', 0.12, 0.22); },
    correct()  { beep(659, 0.1, 'sine', 0.14); beep(880, 0.16, 'sine', 0.14, 0.09); vibrate(35); },
    wrong()    { beep(233, 0.22, 'sawtooth', 0.09); beep(185, 0.3, 'sawtooth', 0.08, 0.12); vibrate([60, 40, 60]); },
    timeout()  { beep(330, 0.18, 'square', 0.07); beep(262, 0.25, 'square', 0.07, 0.14); },
    tick()     { beep(880, 0.04, 'sine', 0.05); },
    finish()   { [523, 659, 784, 1047].forEach((f, i) => beep(f, 0.18, 'sine', 0.13, i * 0.13)); vibrate([40, 60, 40, 60, 120]); },

    // ---- конфетти ----
    confetti(canvas, seconds) {
      const dur = (seconds || 2.6) * 1000;
      const cx = canvas.getContext('2d');
      const resize = () => {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
      };
      resize();
      window.addEventListener('resize', resize);

      const COLORS = ['#3457d5', '#7b3ff2', '#1e8e3e', '#f9ab00', '#e5484d', '#12b5cb'];
      const parts = [];
      for (let i = 0; i < 160; i++) {
        parts.push({
          x: Math.random() * canvas.width,
          y: -20 - Math.random() * canvas.height * 0.4,
          w: 6 + Math.random() * 8,
          h: 8 + Math.random() * 10,
          vy: 2 + Math.random() * 3.5,
          vx: -1.5 + Math.random() * 3,
          rot: Math.random() * Math.PI * 2,
          vr: -0.15 + Math.random() * 0.3,
          color: COLORS[i % COLORS.length],
        });
      }
      const t0 = performance.now();
      (function frame(now) {
        const dt = now - t0;
        cx.clearRect(0, 0, canvas.width, canvas.height);
        if (dt > dur) { canvas.width = 0; return; }
        for (const p of parts) {
          p.y += p.vy; p.x += p.vx + Math.sin((dt + p.y) / 300) * 0.8;
          p.rot += p.vr;
          cx.save();
          cx.translate(p.x, p.y);
          cx.rotate(p.rot);
          cx.fillStyle = p.color;
          cx.globalAlpha = Math.max(0, 1 - dt / dur);
          cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          cx.restore();
        }
        requestAnimationFrame(frame);
      })(t0);
    },
  };
  return api;
})();
