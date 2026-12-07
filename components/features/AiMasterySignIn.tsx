// @ts-nocheck -- ported verbatim from the Design artifact
"use client";
/* eslint-disable */
import React, { useMemo } from "react";
// Port of AI-Mastery-Online src/components/SignIn.tsx + Starfield.tsx
// (framer-motion animations reproduced as CSS keyframes). Sign-in buttons removed.

const AIM_CSS = `
@keyframes aimGradient { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }
@keyframes aimNebula { 0%,100% { opacity: 0.02; } 50% { opacity: 0.08; } }
@keyframes aimTwinkle { 0%,100% { opacity: 0.2; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1.2); } }
@keyframes aimFadeUp { from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: none; } }
@keyframes aimPop { from { opacity: 0; transform: scale(0.94); } to { opacity: 1; transform: none; } }
.aim-grad { background-image: linear-gradient(to right, #c084fc, #60a5fa, #c084fc); background-size: 200% auto; -webkit-background-clip: text; background-clip: text; color: transparent; -webkit-text-fill-color: transparent; animation: aimGradient 5s ease infinite; text-shadow: 0 0 10px rgba(139,92,246,0.5), 0 0 20px rgba(59,130,246,0.3); }
@media (prefers-reduced-motion: reduce) { .aim-root *:not(.aim-star), .aim-root *::before, .aim-root *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; } }
`;

// Shooting star: 1.2s run, then a 6–10s pause, repeating.
function shootingKeyframes(name, run, cycle) {
  const p = (t) => ((t / cycle) * 100).toFixed(3) + '%';
  return `@keyframes ${name} {
    0% { transform: translate(0,0) scaleX(0); opacity: 0; }
    ${p(run * 0.333)} { transform: translate(133px,133px) scaleX(1.2); opacity: 1; }
    ${p(run * 0.667)} { transform: translate(267px,267px) scaleX(1); opacity: 0.8; }
    ${p(run)} { transform: translate(400px,400px) scaleX(0); opacity: 0; }
    100% { transform: translate(400px,400px) scaleX(0); opacity: 0; }
  }`;
}

const AiMasterySignIn = () => {
  const stars = useMemo(
    () =>
      Array.from({ length: 500 }).map((_, i) => {
        const p = Math.random();
        let size = 0.5 + Math.random() * 0.5;
        let glow = false;
        if (p > 0.9) { size = 2.5 + Math.random() * 1.0; glow = true; }
        else if (p > 0.7) { size = 1.5 + Math.random() * 0.5; }
        const colorRoll = Math.random();
        let color = '#ffffff';
        if (colorRoll > 0.9) color = '#e0f2fe';
        else if (colorRoll > 0.8) color = '#f5f3ff';
        return { id: i, size, x: Math.random() * 100, y: Math.random() * 100, color, glow,
          duration: 2 + Math.random() * 4, delay: Math.random() * 10 };
      }),
    []
  );

  const nebulas = [
    { id: 'n1', color: '#7c3aed', top: '-10%', left: '-5%', size: '70%', delay: 0 },
    { id: 'n2', color: '#2563eb', bottom: '-15%', right: '-10%', size: '80%', delay: 4 },
    { id: 'n3', color: '#7c3aed', top: '15%', right: '5%', size: '50%', delay: 8 },
    { id: 'n4', color: '#2563eb', bottom: '5%', left: '0%', size: '60%', delay: 12 },
  ];

  const shooting = useMemo(
    () =>
      [
        { id: 's1', delay: 0, top: '10%', left: '20%' },
        { id: 's2', delay: 4, top: '40%', left: '5%' },
        { id: 's3', delay: 8, top: '5%', left: '60%' },
      ].map((s) => ({ ...s, cycle: 1.2 + 6 + Math.random() * 4 })),
    []
  );

  const css = AIM_CSS + shooting.map((s) => shootingKeyframes('aimShoot_' + s.id, 1.2, s.cycle)).join('\n');
  const h = React.createElement;

  return h('div', {
      className: 'aim-root',
      style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        overflow: 'hidden', background: '#000', color: '#fff', fontFamily: "'Inter', system-ui, sans-serif", userSelect: 'none' },
    },
    h('style', null, css),
    // Starfield
    h('div', { style: { pointerEvents: 'none', position: 'absolute', inset: 0, zIndex: 0, overflow: 'hidden', background: '#000' } },
      nebulas.map((n) =>
        h('div', { key: n.id, style: { position: 'absolute', borderRadius: '9999px', filter: 'blur(180px)', backgroundColor: n.color,
          width: n.size, height: n.size, top: n.top, left: n.left, bottom: n.bottom, right: n.right, opacity: 0.02,
          animation: `aimNebula 20s ease-in-out ${n.delay}s infinite` } })
      ),
      shooting.map((s) =>
        h('div', { key: s.id, style: { pointerEvents: 'none', position: 'absolute', zIndex: 0, height: '1px', width: '40px',
          transformOrigin: 'left', top: s.top, left: s.left, opacity: 0,
          backgroundImage: 'linear-gradient(to right, transparent, #fff, transparent)',
          animation: `aimShoot_${s.id} ${s.cycle}s linear ${s.delay}s infinite` } })
      ),
      stars.map((st) =>
        h('div', { key: st.id, className: 'aim-star', style: { position: 'absolute', borderRadius: '9999px', willChange: 'opacity, transform', width: st.size + 'px', height: st.size + 'px',
          left: st.x + '%', top: st.y + '%', backgroundColor: st.color, boxShadow: st.glow ? `0 0 8px ${st.color}` : 'none',
          opacity: 0.3, transform: 'scale(0.9)', animation: `aimTwinkle ${st.duration}s ease-in-out ${st.delay}s infinite` } })
      )
    ),
    // Content
    h('div', { style: { position: 'relative', zIndex: 10, display: 'flex', width: '100%', maxWidth: '448px', flexDirection: 'column',
        alignItems: 'center', padding: '0 32px', boxSizing: 'border-box', animation: 'aimFadeUp 0.7s ease-out both' } },
      h('h1', { style: { margin: '0 0 16px', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
          animation: 'aimPop 0.8s ease 0.1s both' } },
        h('span', { className: 'aim-grad', style: { fontFamily: "'Orbitron', sans-serif", fontSize: '72px', lineHeight: 0.85,
          fontWeight: 900, letterSpacing: '-0.05em' } }, 'AI'),
        h('span', { className: 'aim-grad', style: { fontFamily: "'Orbitron', sans-serif", fontSize: '30px', lineHeight: '36px',
          fontWeight: 700, letterSpacing: '0.4em', marginRight: '-0.4em', marginTop: '8px', opacity: 0.9 } }, 'MASTERY')
      ),
      h('p', { style: { margin: 0, maxWidth: '320px', textAlign: 'center', fontFamily: "'Inter', system-ui, sans-serif", fontSize: '14px',
          lineHeight: 1.625, fontWeight: 300, color: '#9ca3af' } },
        'Your personal galaxy of AI tools, organised and ready to launch.')
    )
  );
};

export default AiMasterySignIn;
