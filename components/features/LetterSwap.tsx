// @ts-nocheck -- ported verbatim from the Design artifact
"use client";
/* eslint-disable */
import React, { useState, useRef } from "react";

function StaggeredLetters({ label, reverse = false, pingpong = false, staggerFrom = 'first', staggerDuration = 0.03, color = '#1877f2', fontSize = '20px', fontWeight = 400, fontStyle = 'normal', fontFamily = "'Poppins', sans-serif", letterSpacing = '-0.2px' }) {
  const [phase, setPhase] = useState('rest'); // rest | out
  const timerRef = useRef(null);
  const chars = label.split('');
  const n = chars.length;
  const sizePx = parseFloat(fontSize) || 20;
  const cellH = Math.round(sizePx * 1.3);
  const textStyle = { color, fontSize: sizePx + 'px', fontWeight, fontStyle, fontFamily, letterSpacing };

  const delayFor = (i) => {
    let base;
    if (staggerFrom === 'center') base = Math.abs(i - (n - 1) / 2);
    else if (staggerFrom === 'last') base = n - 1 - i;
    else base = i;
    return base * staggerDuration;
  };
  const maxDelay = delayFor(staggerFrom === 'center' ? 0 : n - 1);

  const slide = reverse ? 1 : -1; // direction the band travels to reveal the duplicate

  const enter = () => {
    if (pingpong) { setPhase('out'); return; }
    if (timerRef.current) return;
    setPhase('out');
    const totalMs = (maxDelay + 0.35) * 1000 + 300;
    timerRef.current = setTimeout(() => { setPhase('rest'); timerRef.current = null; }, totalMs);
  };
  const leave = () => { if (pingpong) setPhase('rest'); };

  return React.createElement(
    'span',
    { onMouseEnter: enter, onMouseLeave: leave, style: { display: 'inline-flex', cursor: 'pointer' } },
    chars.map((ch, i) => {
      const display = ch === ' ' ? '\u00A0' : ch;
      const delay = delayFor(i) + 's';
      const out = phase === 'out';
      const transition = `transform 0.35s cubic-bezier(0.22, 1, 0.36, 1) ${delay}`;
      const shiftPx = (out ? slide * cellH : 0) + 'px';
      return React.createElement(
        'span',
        { key: i, style: { display: 'inline-block', overflow: 'hidden', height: cellH + 'px', position: 'relative', verticalAlign: 'top' } },
        React.createElement(
          'span',
          { style: { display: 'block', height: cellH + 'px', lineHeight: cellH + 'px', whiteSpace: 'pre', transform: `translateY(${shiftPx})`, transition, ...textStyle } },
          display
        ),
        React.createElement(
          'span',
          { style: { position: 'absolute', left: 0, top: (-slide * cellH) + 'px', width: '100%', height: cellH + 'px', lineHeight: cellH + 'px', whiteSpace: 'pre', transform: `translateY(${shiftPx})`, transition, ...textStyle } },
          display
        )
      );
    })
  );
}

const LetterSwapForward = (props) => StaggeredLetters({ ...props, pingpong: false });
const LetterSwapPingPong = (props) => StaggeredLetters({ ...props, pingpong: true });

export { LetterSwapForward };
export { LetterSwapPingPong };
