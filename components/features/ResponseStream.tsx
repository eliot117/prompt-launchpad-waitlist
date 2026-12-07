// @ts-nocheck -- ported verbatim from the Design artifact
"use client";
/* eslint-disable */
import React, { useState, useEffect } from "react";

let injected = false;
function injectKeyframes() {
  if (injected) return;
  injected = true;
  const style = document.createElement('style');
  style.textContent = `@keyframes rsFadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: translateY(0); } }`;
  document.head.appendChild(style);
}

const ResponseStream = ({ textStream, fadeDuration = 900, segmentDelay = 55, loopPause = 2600, color = '#3c3c43', fontSize = '13px', lineHeight = 1.7, fontWeight = 300 }) => {
  const [gen, setGen] = useState(0);

  useEffect(() => {
    injectKeyframes();
    let cancelled = false;
    const words = textStream.split(/\s+/).filter(Boolean);
    const cycleMs = words.length * segmentDelay + fadeDuration + loopPause;
    let timer = null;
    const loop = () => {
      if (cancelled) return;
      setGen((g) => g + 1);
      timer = setTimeout(loop, cycleMs);
    };
    timer = setTimeout(loop, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [textStream, segmentDelay, fadeDuration, loopPause]);

  const lines = textStream.split('\n');
  let wordIdx = 0;

  return React.createElement(
    'div',
    { style: { color, fontSize, lineHeight, fontWeight, fontFamily: "'Poppins', sans-serif" } },
    lines.map((line, li) =>
      React.createElement(
        'div',
        { key: li, style: { marginBottom: li < lines.length - 1 ? '0.9em' : 0 } },
        line.split(' ').map((w) => {
          const i = wordIdx++;
          return React.createElement(
            'span',
            {
              key: gen + '-' + i,
              style: {
                display: 'inline-block',
                opacity: 0,
                animation: `rsFadeIn ${fadeDuration}ms ease forwards`,
                animationDelay: (i * segmentDelay) + 'ms'
              }
            },
            w + '\u00A0'
          );
        })
      )
    )
  );
};

export default ResponseStream;
