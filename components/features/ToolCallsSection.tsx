// @ts-nocheck -- ported verbatim from the Design artifact
"use client";
/* eslint-disable */
import React, { useState } from "react";
// Port of heygaia's Tool Calls Section (21st.dev), demo data and icons unchanged.
// `revealed` = how many tool calls have appeared so far (the page drives it to animate the run).

const TC_CSS = `
@keyframes tcFadeIn { from { opacity: 0; } to { opacity: 1; } }
.tc-hdr { color: #71717a; } .tc-hdr:hover { color: #18181b; }
.tc-row:hover .tc-msg-d { color: #18181b; }
@media (prefers-reduced-motion: reduce) { .tc-root * { animation: none !important; } }
`;

const TC_DATA = [
  { tool_name: 'send_email', tool_category: 'gmail', integration_name: 'Gmail', message: 'Sent email to the team',
    inputs: { to: 'team@company.com', subject: 'Weekly sync notes' }, output: 'Email delivered successfully to 4 recipients.' },
  { tool_name: 'create_event', tool_category: 'google_calendar', integration_name: 'Google Calendar', message: 'Created meeting for tomorrow at 2 PM',
    inputs: { title: 'Product review', start: '2:00 PM', duration: '45m' } },
  { tool_name: 'code_analysis', tool_category: 'executor', message: 'Executed code analysis task',
    output: 'Analyzed 128 files, found 3 potential improvements.' },
  { tool_name: 'scheduling_handoff', tool_category: 'handoff', message: 'Delegated to scheduling assistant' },
];

const tcH = React.createElement;
const tcPath = (d, extra) => tcH('path', Object.assign({ d, stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: 1.5 }, extra || {}));

const TcChevron = ({ open, size }) =>
  tcH('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true',
      style: { transition: 'transform 0.2s', transform: open ? 'rotate(180deg)' : 'none', flexShrink: 0 } },
    tcPath('M18 9.00005C18 9.00005 13.5811 15 12 15C10.4188 15 6 9 6 9'));

const TcIcon = ({ cat, size }) => {
  if (cat === 'gmail' || cat === 'google_calendar') {
    const src = cat === 'gmail' ? 'assets/tools/gmail.svg' : 'assets/tools/google_calendar.webp';
    return tcH('div', { style: { borderRadius: 8, padding: 4, background: '#e4e4e7', display: 'flex' } },
      tcH('img', { alt: cat + ' Icon', width: size, height: size, src, style: { aspectRatio: '1', objectFit: 'contain', display: 'block' } }));
  }
  if (cat === 'executor') {
    return tcH('div', { style: { borderRadius: 8, padding: 4, background: 'rgba(20,184,166,0.2)', color: '#2dd4bf', display: 'flex' } },
      tcH('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        tcPath('M14 21H16M14 21C13.1716 21 12.5 20.3284 12.5 19.5V17L12 17M14 21H10M10 21H8M10 21C10.8284 21 11.5 20.3284 11.5 19.5V17L12 17M12 17V21'),
        tcPath('M16 3H8C5.17157 3 3.75736 3 2.87868 3.87868C2 4.75736 2 6.17157 2 9V11C2 13.8284 2 15.2426 2.87868 16.1213C3.75736 17 5.17157 17 8 17H16C18.8284 17 20.2426 17 21.1213 16.1213C22 15.2426 22 13.8284 22 11V9C22 6.17157 22 4.75736 21.1213 3.87868C20.2426 3 18.8284 3 16 3Z'),
        tcPath('M16 8L17.2265 9.05719C17.7422 9.50163 18 9.72386 18 10C18 10.2761 17.7422 10.4984 17.2265 10.9428L16 12'),
        tcPath('M8 8L6.77346 9.05719C6.25782 9.50163 6 9.72386 6 10C6 10.2761 6.25782 10.4984 6.77346 10.9428L8 12'),
        tcPath('M13 7L11 13')));
  }
  return tcH('div', { style: { borderRadius: 8, padding: 4, background: 'rgba(14,165,233,0.2)', color: '#38bdf8', display: 'flex' } },
    tcH('svg', { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
      tcPath('M20.302 4.25276C21.5 5.6554 21.5 7.77027 21.5 12C21.5 16.2297 21.5 18.3446 20.302 19.7472C20.1319 19.9464 19.9464 20.1319 19.7472 20.302C18.3446 21.5 16.2297 21.5 12 21.5C7.77027 21.5 5.6554 21.5 4.25276 20.302C4.05358 20.1319 3.86808 19.9464 3.69797 19.7472C2.5 18.3446 2.5 16.2297 2.5 12C2.5 7.77027 2.5 5.6554 3.69797 4.25276C3.86808 4.05358 4.05358 3.86808 4.25276 3.69797C5.6554 2.5 7.77027 2.5 12 2.5C16.2297 2.5 18.3446 2.5 19.7472 3.69797C19.9464 3.86808 20.1319 4.05358 20.302 4.25276Z'),
      tcPath('M15 9L8 16', { strokeLinejoin: undefined }),
      tcPath('M10 8.11274C10 8.11274 14.8288 7.70569 15.5615 8.43847C16.2943 9.17125 15.8872 14 15.8872 14')));
};

const tcRenderContent = (content) => {
  if (typeof content === 'string') return tcH('span', { style: { color: '#3f3f46', lineHeight: 1.5 } }, content);
  return tcH('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
    Object.keys(content).map((k) =>
      tcH('span', { key: k, style: { color: '#3f3f46', lineHeight: 1.5 } },
        tcH('span', { style: { fontWeight: 600 } }, k + ': '), String(content[k]))));
};

const ToolCallsSection = ({ revealed = 4, iconSize = 21 }) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [expandedCalls, setExpandedCalls] = useState(new Set());
  const n = Math.max(1, Math.min(TC_DATA.length, Number(revealed) || 0));
  // Every row is laid out from the start (fixed size, nothing shifts); rows fade in as they are revealed.
  const toolCalls = TC_DATA;
  const FADE = 'opacity 0.8s cubic-bezier(0.4,0,0.2,1)';
  const toggle = (i) => setExpandedCalls((prev) => { const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s; });

  const seen = new Set();
  const unique = toolCalls.map((c, i) => ({ c, i })).filter(({ c }) => (seen.has(c.tool_category) ? false : (seen.add(c.tool_category), true)));

  return tcH('div', { className: 'tc-root', style: { width: 'fit-content', maxWidth: '35rem', animation: 'tcFadeIn 0.6s ease both' } },
    tcH('style', null, TC_CSS),
    tcH('button', { type: 'button', className: 'tc-hdr', onClick: () => setIsExpanded(!isExpanded),
        style: { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', padding: '8px 0', border: 'none', background: 'transparent', font: 'inherit', transition: 'color 0.2s' } },
      tcH('div', { style: { display: 'flex', minHeight: 32, alignItems: 'center' } },
        unique.map(({ c, i: idx }, i) =>
          tcH('div', { key: c.tool_category, style: { position: 'relative', display: 'flex', minWidth: 32, alignItems: 'center', justifyContent: 'center',
              marginLeft: i === 0 ? 0 : -8, rotate: i % 2 === 0 ? '8deg' : '-8deg', zIndex: i,
              opacity: idx < n ? 1 : 0, transition: FADE } },
            tcH(TcIcon, { cat: c.tool_category, size: iconSize })))
      ),
      tcH('span', { style: { fontSize: 12, lineHeight: '16px', fontWeight: 500, minWidth: 74, textAlign: 'left' } },
        'Used ' + n + ' tool' + (n > 1 ? 's' : '')),
      tcH(TcChevron, { open: isExpanded, size: 18 })
    ),
    tcH('div', { style: { overflow: 'hidden', transition: 'all 0.2s', maxHeight: isExpanded ? 2000 : 0, opacity: isExpanded ? 1 : 0 } },
      tcH('div', { style: { paddingTop: 4 } },
        toolCalls.map((call, index) => {
          const hasCategoryText = call.tool_category && call.tool_category !== 'unknown';
          const hasDetails = !!(call.inputs || call.output);
          const open = expandedCalls.has(index);
          const catLabel = call.integration_name || call.tool_category.replace(/_/g, ' ').split(' ')
            .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
          return tcH('div', { key: call.tool_name, 'aria-hidden': index < n ? undefined : 'true', style: { display: 'flex', alignItems: 'stretch', gap: 8, opacity: index < n ? 1 : 0, transition: FADE, pointerEvents: index < n ? 'auto' : 'none' } },
            tcH('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', alignSelf: 'stretch' } },
              tcH('div', { style: { minHeight: 32, minWidth: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } },
                tcH(TcIcon, { cat: call.tool_category, size: iconSize })),
              index < toolCalls.length - 1 ? tcH('div', { style: { width: 1, flex: 1, background: '#d4d4d8', minHeight: 16, opacity: index + 1 < n ? 1 : 0, transition: FADE } }) : null
            ),
            tcH('div', { style: { flex: 1, minWidth: 0 } },
              tcH('button', { type: 'button', className: hasDetails ? 'tc-row' : '', onClick: () => hasDetails && toggle(index),
                  style: { display: 'flex', alignItems: 'center', gap: 4, cursor: hasDetails ? 'pointer' : 'default', padding: hasCategoryText ? 0 : '8px 0 0',
                    border: 'none', background: 'transparent', font: 'inherit', color: '#52525b' } },
                tcH('p', { className: hasDetails ? 'tc-msg-d' : '', style: { margin: 0, fontSize: 12, lineHeight: '16px', color: '#52525b', fontWeight: 500, transition: 'color 0.2s', textAlign: 'left' } },
                  call.message),
                hasDetails ? tcH(TcChevron, { open, size: 14 }) : null
              ),
              hasCategoryText ? tcH('p', { style: { margin: 0, fontSize: 11, lineHeight: '16px', color: '#a1a1aa' } }, catLabel) : null,
              open && hasDetails
                ? tcH('div', { style: { marginTop: 8, marginBottom: 12, fontSize: 11, background: '#f4f4f5', borderRadius: 12, padding: 12, width: 'fit-content',
                      display: 'flex', flexDirection: 'column', gap: 8 } },
                    call.inputs ? tcH('div', { style: { display: 'flex', flexDirection: 'column' } },
                      tcH('span', { style: { color: '#a1a1aa', fontWeight: 500, marginBottom: 4 } }, 'Input'), tcRenderContent(call.inputs)) : null,
                    call.output ? tcH('div', { style: { display: 'flex', flexDirection: 'column' } },
                      tcH('span', { style: { color: '#a1a1aa', fontWeight: 500, marginBottom: 4 } }, 'Output'), tcRenderContent(call.output)) : null)
                : null
            )
          );
        })
      )
    )
  );
};

export default ToolCallsSection;
