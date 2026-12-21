// @ts-nocheck -- ported verbatim from the Design artifact
"use client";
/* eslint-disable */
// Dictation bento box: real speech-to-text in the browser (Web Speech API), started by the voice pill.
// Spoken words peel off the glyph mound and land in the input; send fades the input away and brings it back empty.
// Visuals ported from 21st.dev: kedhareswer/glyph-mound-voice-input and molecule-lab-rushil/voice-input.
// Always animates: deliberately not gated on prefers-reduced-motion.
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, Fragment } from "react";

const h = React.createElement;

// Seconds on the component's own clock
const FLIGHT = 0.62; // mound to word
const RESOLVE = 0.5; // blur to sharp
const MAX_LISTEN = 120;
// Milliseconds. Same 0.6s fade as the Extension box's input.
const FADE = 600;

const MESSAGES = {
  unsupported: 'Dictation needs Chrome, Edge or Safari.',
  blocked: 'Microphone is blocked here. Allow it to try dictation.',
  nomic: 'No microphone found.',
  network: 'Speech service unavailable. Please try again.'
};

const hn = (a, b, c) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (v) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};

const TIER_FAINT = ".,:;~-=+'";
const TIER_LOW = '()/|1?ijltfrxvnuczj';
const TIER_MID = 'JUYXCLQ0Zmwqpdbkhao';
const TIER_HIGH = '*#%&8$BMW@';
function pickChar(v) {
  const tier = v < 0.12 ? TIER_FAINT : v < 0.38 ? TIER_LOW : v < 0.62 ? TIER_MID : TIER_HIGH;
  return tier[(Math.random() * tier.length) | 0];
}

const INK = '#141416';
const MUTED = '#757575'; // placeholder grey
const GRAIN = '20,20,22';
const PRIMARY = '#1877f2';

const CSS = `
  @keyframes ddSpin { 0% { transform: rotate(0deg) } 50% { transform: rotate(180deg) } 100% { transform: rotate(360deg) } }
  @keyframes ddBar { 0%, 100% { height: 2px } 33.33% { height: var(--dd-a) } 66.66% { height: var(--dd-b) } }
  .dd-btn:focus-visible { outline: 2px solid ${PRIMARY}; outline-offset: 2px; }
`;

const micIcon = (size) =>
  h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block' } },
    h('rect', { x: 9, y: 2.5, width: 6, height: 12, rx: 3 }),
    h('path', { d: 'M5 11a7 7 0 0 0 14 0' }),
    h('path', { d: 'M12 18v3.5' }));

// The pill button: mic at rest; spinning square, frequency bars and timer while listening.
function VoiceButton({ listening, seconds, onPress }) {
  const bars = useMemo(() => Array.from({ length: 12 }, () => [3 + Math.random() * 10, 3 + Math.random() * 5]), []);
  const shown = useRef(0);
  if (listening) shown.current = seconds; // keep the last time while the pill closes
  const s = shown.current;
  const time = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  return h('button', {
    type: 'button',
    className: 'dd-btn',
    onClick: onPress,
    'aria-label': listening ? 'Stop dictation' : 'Start dictation',
    style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 11, margin: 0, border: '1px solid #d5e3f5', borderRadius: 999, background: '#ffffff', color: PRIMARY, boxShadow: '0 6px 18px rgba(24,119,242,0.28), 0 1px 3px rgba(24,119,242,0.18)', cursor: 'pointer', fontFamily: 'inherit' }
  },
    h('span', { style: { width: 28, height: 28, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } },
      listening
        ? h('span', { style: { display: 'block', width: 18, height: 18, borderRadius: 4, background: PRIMARY, animation: 'ddSpin 2s ease-in-out infinite' } })
        : micIcon(28)),
    h('span', {
      'aria-hidden': !listening,
      style: { display: 'flex', alignItems: 'center', gap: 8, overflow: 'hidden', height: 24, width: listening ? 94 : 0, marginLeft: listening ? 8 : 0, opacity: listening ? 1 : 0, transition: 'width 0.4s ease, margin-left 0.4s ease, opacity 0.4s ease' }
    },
      h('span', { style: { display: 'flex', alignItems: 'center', gap: 2, width: 46, flexShrink: 0 } },
        bars.map((b, i) => h('span', {
          key: i,
          style: { display: 'block', width: 2, height: 2, borderRadius: 2, background: PRIMARY, '--dd-a': b[0].toFixed(1) + 'px', '--dd-b': b[1].toFixed(1) + 'px', animation: listening ? `ddBar 1s ease-in-out ${(i * 0.05).toFixed(2)}s infinite` : 'none' }
        }))),
      h('span', { style: { width: 40, flexShrink: 0, textAlign: 'center', fontSize: 12, lineHeight: '16px', color: '#5b5f66', fontVariantNumeric: 'tabular-nums' } }, time)));
}

export default function DictationDemo({
  placeholder = 'Tap the mic and speak',
  listeningLabel = 'Listening\u2026',
  startingLabel = 'Waiting for the microphone\u2026',
  height = 340
}) {
  const cardRef = useRef(null);
  const canvasRef = useRef(null);
  const scrollRef = useRef(null);
  const wordRefs = useRef([]);
  // idle | starting | listening | finishing | sending
  const [phase, setPhaseState] = useState('idle');
  const [words, setWords] = useState([]);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');
  const [faded, setFaded] = useState(false);

  // Mutable engine state lives in one ref so the frame loop never re-renders.
  const eng = useRef({ clock: 0, env: 0, phase: 'idle', words: [], spawns: [], spawned: 0, seen: 0, particles: [], chars: [], base: '', rec: null, recAt: 0, quickEnds: 0, listenAt: 0, seconds: 0, timers: [] });

  const go = useCallback((p) => { eng.current.phase = p; setPhaseState(p); }, []);

  // Take the full transcript so far; only words that are new get the fly-in.
  const showText = useCallback((text) => {
    const e = eng.current;
    const next = text.split(/\s+/).filter(Boolean);
    e.spawns.length = Math.min(e.spawns.length, next.length);
    e.spawned = Math.min(e.spawned, next.length);
    for (let i = e.spawns.length; i < next.length; i++) {
      const prev = i > 0 ? e.spawns[i - 1] : -Infinity;
      // A word the recogniser dropped and brought back shows at once, without flying in again.
      e.spawns.push(i < e.seen ? e.clock - 10 : Math.max(e.clock, prev + 0.07));
    }
    e.seen = Math.max(e.seen, next.length);
    e.words = next;
    setWords(next);
  }, []);

  const clearText = useCallback(() => {
    const e = eng.current;
    e.base = '';
    e.seen = 0;
    e.particles = [];
    showText('');
  }, [showText]);

  const dropRec = useCallback(() => {
    const e = eng.current;
    const rec = e.rec;
    e.rec = null; // handlers check this, so late events are ignored
    if (rec) { try { rec.abort(); } catch (err) { /* already ended */ } }
  }, []);

  const fail = useCallback((kind) => {
    dropRec();
    setError(MESSAGES[kind]);
    go('idle');
  }, [dropRec, go]);

  const listen = useCallback(() => {
    const e = eng.current;
    const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Rec) { fail('unsupported'); return; }
    // Refused on the first tap: say so. Refused on a restart after a pause: just stop, keeping the words.
    const refused = () => {
      if (e.phase === 'starting') { fail('blocked'); return; }
      dropRec();
      e.base = e.words.join(' ');
      go('idle');
    };
    const rec = new Rec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';
    rec.onstart = () => {
      if (rec !== e.rec) return;
      e.recAt = performance.now();
      if (e.phase === 'starting') { e.listenAt = e.recAt; e.quickEnds = 0; go('listening'); }
    };
    rec.onresult = (ev) => {
      if (rec !== e.rec) return;
      let said = '';
      for (let i = 0; i < ev.results.length; i++) said += ' ' + ev.results[i][0].transcript;
      showText(e.base + ' ' + said);
    };
    rec.onerror = (ev) => {
      if (rec !== e.rec) return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') refused();
      else if (ev.error === 'audio-capture') fail('nomic');
      else if (ev.error === 'network') fail('network');
      // no-speech and aborted fall through to onend
    };
    rec.onend = () => {
      if (rec !== e.rec) return;
      e.rec = null;
      e.base = e.words.join(' ');
      if (e.phase === 'listening') {
        // Browsers end a session after a pause: carry on until the user taps stop.
        const quick = !e.recAt || performance.now() - e.recAt < 500; // ended at once, or never started
        e.quickEnds = quick ? e.quickEnds + 1 : 0;
        if (e.quickEnds > 3) fail('network');
        else listen();
      } else if (e.phase === 'starting') fail('blocked');
      else if (e.phase === 'finishing') go('idle');
    };
    e.rec = rec;
    e.recAt = 0;
    try { rec.start(); } catch (err) { refused(); }
  }, [dropRec, fail, go, showText]);

  const stop = useCallback(() => {
    const e = eng.current;
    if (e.phase === 'starting') { dropRec(); go('idle'); return; }
    if (e.phase !== 'listening') return;
    go('finishing');
    const rec = e.rec;
    if (rec) { try { rec.stop(); } catch (err) { /* already ended */ } }
    // The last words normally arrive before onend; never hang if it doesn't come.
    e.timers.push(setTimeout(() => {
      if (e.phase === 'finishing' && e.rec === rec) { dropRec(); e.base = e.words.join(' '); go('idle'); }
    }, 2500));
  }, [dropRec, go]);

  const onPress = () => {
    const e = eng.current;
    if (e.phase === 'listening' || e.phase === 'starting') { stop(); return; }
    if (e.phase !== 'idle') return;
    setError('');
    setSeconds(0);
    e.seconds = 0;
    e.base = e.words.join(' ');
    go('starting');
    listen();
  };

  // Send: the input fades away, then fades back in empty.
  const onSend = () => {
    const e = eng.current;
    if (!e.words.length || e.phase === 'sending') return;
    dropRec();
    go('sending');
    setFaded(true);
    e.timers.push(setTimeout(() => { clearText(); setError(''); }, FADE));
    e.timers.push(setTimeout(() => setFaded(false), FADE + 250));
    e.timers.push(setTimeout(() => go('idle'), FADE * 2 + 250));
  };

  // Keep the newest words in view.
  useLayoutEffect(() => {
    wordRefs.current.length = words.length;
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [words]);

  useEffect(() => {
    const card = cardRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas && canvas.getContext('2d');
    if (!card || !ctx) return undefined;
    const e = eng.current;

    let w = 0;
    let ht = 0;
    let dpr = 1;
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      w = card.clientWidth;
      ht = card.clientHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(ht * dpr);
      canvas.style.width = w + 'px';
      canvas.style.height = ht + 'px';
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(card);
    // Never keep the mic open when the box is out of sight.
    let visible = true;
    const io = new IntersectionObserver((en) => {
      visible = en[en.length - 1].isIntersecting;
      if (!visible) stop();
    });
    io.observe(card);
    const onHide = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', onHide);

    let raf = 0;
    let last = performance.now();

    const moundCentre = (t) => w * (0.52 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));

    // Relative height of the mound at x: a sand pile with a wandering hump and a speech-like beat.
    const shape = (x, t) => {
      const c = moundCentre(t);
      const dx = Math.abs(x - c) / (w * 0.33);
      const tri = dx < 1 ? Math.pow(1 - dx, 1.15) : 0;
      const gau = Math.exp(-Math.pow((x - c) / (w * 0.15), 2));
      const so = w * 0.1 * Math.sin(t * 1.3 + 1);
      const sec = 0.3 * Math.exp(-Math.pow((x - c - so) / (w * 0.06), 2));
      const so2 = -w * 0.14 * Math.sin(t * 0.7 + 2);
      const third = 0.22 * Math.max(0, Math.sin(t * 1.9)) * Math.exp(-Math.pow((x - c - so2) / (w * 0.05), 2));
      const loud = 0.7 + 0.22 * (0.5 + 0.5 * Math.sin(t * 8.3)) * (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) + 0.08 * Math.sin(t * 11.3 + x * 0.035);
      return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * loud;
    };

    const at = (p, u) => {
      const q = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      const a = 1 - q;
      return [a * a * p.x0 + 2 * a * q * p.cx + q * q * p.x1, a * a * p.y0 + 2 * a * q * p.cy + q * q * p.y1];
    };

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (!visible || document.hidden) return;
      e.clock += dt;
      const t = e.clock;

      if (e.phase === 'listening') {
        const secs = Math.floor((performance.now() - e.listenAt) / 1000);
        if (secs !== e.seconds) { e.seconds = secs; setSeconds(secs); }
        if (secs >= MAX_LISTEN) stop();
      }

      for (let i = 0; i < e.spawns.length; i++) {
        const el = wordRefs.current[i];
        if (!el) continue;
        const p = clamp01((t - e.spawns[i] - FLIGHT + 0.1) / RESOLVE);
        const op = p <= 0 ? 0 : 0.3 + 0.7 * smooth(p);
        const blur = 7 * (1 - smooth(p));
        el.style.opacity = op.toFixed(3);
        el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
      }

      // The mound rises while listening, sinks to a low shimmer while the last words settle, then goes.
      const target = e.phase === 'listening' ? 1 : e.phase === 'finishing' ? 0.24 : 0;
      e.env += (target - e.env) * (1 - Math.exp(-dt * 3.5));
      const env = e.env;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, ht);
      if (w === 0) return;
      if (env < 0.005 && !e.particles.length && e.spawned >= e.spawns.length) return;
      const base = ht - 6;

      if (env > 0.005) {
        const cw = 5.0;
        const rh = 7.6;
        const rows = 12;
        const cols = Math.floor((w - 8) / cw);
        const x0 = (w - cols * cw) / 2;
        if (e.chars.length !== cols * rows) e.chars = new Array(cols * rows).fill('');
        ctx.font = '500 7.8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const c = moundCentre(t);
        for (let ci = 0; ci < cols; ci++) {
          const x = x0 + (ci + 0.5) * cw;
          const hp = env * 52 * shape(x, t);
          const floor = env * Math.exp(-Math.pow((x - c) / (w * 0.33), 8));
          for (let r = 0; r < rows; r++) {
            const idx = ci * rows + r;
            const yc = r * rh + rh / 2;
            const d = hp - yc;
            let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.3) : -1;
            if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.18 + 0.3 * floor);
            let alpha;
            if (lv < 0) {
              // A few loose characters float just above the surface.
              if (d < -14 || Math.abs(x - c) > w * 0.34) continue;
              const seed = Math.sin(idx * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453;
              if (seed - Math.floor(seed) > 0.1 * env) continue;
              lv = 0.05;
              alpha = 0.32 * env;
            } else {
              const n = hn(ci, r, Math.floor(t * 12));
              if (r > 0 && n < 0.1 * (1 - lv)) continue;
              lv = clamp01(lv * (0.75 + 0.4 * n));
              alpha = (0.22 + 0.78 * lv) * Math.min(1, env * 3);
            }
            if (!e.chars[idx] || Math.random() < 0.32) e.chars[idx] = pickChar(lv);
            ctx.fillStyle = `rgba(${GRAIN},${alpha.toFixed(3)})`;
            ctx.fillText(e.chars[idx], x, base - yc + 2);
          }
        }
      }

      // Particles: peel off the mound and stream to the word
      while (e.spawned < e.spawns.length && t >= e.spawns[e.spawned]) {
        const i = e.spawned;
        const el = wordRefs.current[i];
        if (!el) break; // not rendered yet: try again next frame
        e.spawned++;
        if (t - e.spawns[i] > 1) continue;
        const cr = canvas.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const k0 = cr.width ? w / cr.width : 1; // undo any zoom on the design canvas
        const rw = r.width * k0;
        const rhh = r.height * k0;
        const tx = (r.left - cr.left) * k0;
        const ty = (r.top - cr.top) * k0 + rhh / 2;
        const n = Math.min(30, 14 + Math.round(e.words[i].length * 2));
        const c = moundCentre(t);
        for (let k = 0; k < n; k++) {
          const sx = c + (Math.random() - 0.5) * w * 0.13;
          const sy = base - env * 52 * shape(sx, t) + 4;
          const x1 = tx + Math.random() * rw;
          const y1 = ty + (Math.random() - 0.5) * rhh * 0.7;
          e.particles.push({
            born: e.spawns[i] + Math.random() * 0.3,
            dur: 0.42 + Math.random() * 0.22,
            x0: sx, y0: sy,
            cx: (sx + x1) / 2 + (Math.random() - 0.3) * 50,
            cy: Math.min(sy, y1) - 6 - Math.random() * 26,
            x1, y1,
            size: 1.5 + Math.random() * 1.1
          });
        }
      }

      const keep = [];
      for (const p of e.particles) {
        const u = (t - p.born) / p.dur;
        if (u < 0) { keep.push(p); continue; }
        if (u > 1.45) continue;
        keep.push(p);
        const fade = u <= 1 ? 1 : 1 - (u - 1) / 0.45;
        const [x, y] = at(p, Math.min(1, u));
        const jx = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
        const jy = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
        if (u > 0.04 && u < 1) {
          const [bx, by] = at(p, Math.max(0, u - 0.07));
          const g = ctx.createLinearGradient(bx, by, x, y);
          g.addColorStop(0, `rgba(${GRAIN},0)`);
          g.addColorStop(1, `rgba(${GRAIN},${(0.4 * fade).toFixed(3)})`);
          ctx.strokeStyle = g;
          ctx.lineWidth = p.size * 0.7;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
        ctx.fillStyle = `rgba(${GRAIN},${(0.95 * fade).toFixed(3)})`;
        ctx.fillRect(x + jx - p.size / 2, y + jy - p.size / 2, p.size, p.size);
      }
      e.particles = keep;

      // Glow: one blurred copy of the frame on top
      if ('filter' in ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 0.22;
        ctx.filter = `blur(${(3 * dpr).toFixed(1)}px)`;
        ctx.drawImage(canvas, 0, 0);
        ctx.restore();
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', onHide);
      e.timers.forEach(clearTimeout);
      e.timers = [];
      dropRec();
    };
  }, [stop, dropRec]);

  const listening = phase === 'listening';
  const canSend = words.length > 0 && phase !== 'sending';
  const hint = words.length ? '' : error || (phase === 'starting' ? startingLabel : listening ? listeningLabel : phase === 'finishing' ? '' : placeholder);

  return h('div', { style: { position: 'relative', width: '100%', height, boxSizing: 'border-box', padding: '0 24px 113px', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', fontFamily: "'Poppins', sans-serif" } },
    h('style', null, CSS),
    h('div', {
      ref: cardRef,
      style: { position: 'relative', width: '100%', maxWidth: 660, height: 178, boxSizing: 'border-box', overflow: 'hidden', borderRadius: 28, border: '1px solid rgba(0,0,0,0.1)', background: '#ffffff', boxShadow: '0 1px 2px rgba(16,24,40,0.05)', textAlign: 'left', opacity: faded ? 0 : 1, transition: `opacity ${FADE}ms ease`, pointerEvents: phase === 'sending' ? 'none' : 'auto' }
    },
      h('div', { ref: scrollRef, role: 'status', 'aria-live': 'polite', style: { position: 'absolute', left: 18, right: 18, top: 16, height: 88, overflowX: 'hidden', overflowY: 'auto', scrollbarWidth: 'none', fontSize: 15, lineHeight: '22px', letterSpacing: '-0.01em' } },
        hint ? h('span', { style: { color: MUTED } }, hint) : null,
        h('p', { style: { margin: 0, color: INK } },
          words.map((wd, i) => h(Fragment, { key: i },
            h('span', { ref: (el) => { wordRefs.current[i] = el; }, style: { display: 'inline-block', maxWidth: '100%', overflowWrap: 'anywhere', opacity: 0 } }, wd),
            i < words.length - 1 ? ' ' : null)))),
      error && words.length ? h('p', { role: 'alert', style: { position: 'absolute', left: 18, right: 56, bottom: 18, margin: 0, fontSize: 12, color: MUTED } }, error) : null,
      h('canvas', { ref: canvasRef, 'aria-hidden': true, style: { position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } }),
      h('button', {
        type: 'button',
        className: 'dd-btn',
        onClick: onSend,
        disabled: !canSend,
        'aria-label': 'Send',
        style: { position: 'absolute', right: 12, bottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, padding: 0, border: 'none', borderRadius: 999, cursor: canSend ? 'pointer' : 'default', color: '#ffffff', background: canSend ? '#0a0a0a' : '#c7c9cc' }
      }, h('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M12 19V5' }), h('path', { d: 'M5 12l7-7 7 7' })))),
    h('div', { style: { position: 'absolute', left: 0, right: 0, bottom: 23, display: 'flex', justifyContent: 'center' } },
      h(VoiceButton, { listening, seconds, onPress })));
}
