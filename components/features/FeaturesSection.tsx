"use client";

import dynamic from "next/dynamic";
import { Playfair_Display } from "next/font/google";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { css } from "@/lib/css";
import { LetterSwapForward, LetterSwapPingPong } from "./LetterSwap";
import ResponseStream from "./ResponseStream";
import ParticleCanvas from "./ParticleCanvas";
import ChatDemo from "./ChatDemo";
import ModelPicker from "./ModelPicker";

// 500 randomly placed stars: render on the client only, so server and browser HTML never disagree.
const AiMasterySignIn = dynamic(() => import("./AiMasterySignIn"), { ssr: false });
// Browser speech recognition and randomised sound bars: client only for the same reason.
const DictationDemo = dynamic(() => import("./DictationDemo"), { ssr: false });

const playfair = Playfair_Display({ subsets: ["latin"], style: ["italic"], weight: ["400"], display: "swap" });

const REFINEMENT_STREAM =
  "Role: You are a senior product designer and front-end engineer who builds clean, modern marketing websites from scratch.\nTask: Design and build a complete, responsive one-page website for the business, including a header with logo and navigation, a hero section with a clear headline and call-to-action, a services section, a testimonials section, and a footer with contact details.\nRequirements: Use the business's real name, services, and location; keep the layout mobile-friendly; follow accessible color contrast and legible type sizes; avoid generic stock-template patterns and filler copy.\nExamples: Reference clean, modern one-page sites in the client's industry as a quality bar, not as a template to copy directly.\nFormat: Deliver production-ready HTML and CSS, organized by section, with inline comments marking where real business content should be dropped in.";

const BLOBS = [
  { hex: "255,255,255", baseX: 67.04, baseY: 45.93, p1: 0.7, p2: 2.1, stops: [0, 19.02, 38.05, 57.07, 76.1] },
  { hex: "27,159,254", baseX: 35.47, baseY: 65.92, p1: 3.4, p2: 5.2, stops: [0, 12.9, 25.8, 38.7, 51.6] },
  { hex: "27,159,254", baseX: 48.33, baseY: 20.11, p1: 1.6, p2: 4.4, stops: [0, 16.75, 33.5, 50.25, 67] },
  { hex: "74,201,255", baseX: 80.81, baseY: 88.03, p1: 5.8, p2: 0.9, stops: [0, 10.28, 20.55, 30.83, 41.1] },
];
const OPAC = [1, 0.844, 0.5, 0.156, 0];
const GRAIN =
  `url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'>` +
  `<filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter>` +
  `<rect width='100%' height='100%' filter='url(%23n)' opacity='0.500'/></svg>")`;

const GLASS = "background:rgba(255,255,255,0.42); backdrop-filter:blur(18px) saturate(100%); -webkit-backdrop-filter:blur(18px) saturate(100%); border:1px solid rgba(255,255,255,0.65); box-shadow:inset 0 1px 3px rgba(255,255,255,0.7), inset 0 -1px 3px rgba(16,24,40,0.06), 0 4px 16px rgba(16,24,40,0.08);";
const CARD = "background:transparent; border:1px solid #eef0f3; box-shadow:0 18px 60px rgba(16,24,40,0.06); overflow:hidden; display:flex; flex-direction:column;";
const EYEBROW = css("margin:0; font-size:10px; font-weight:600; letter-spacing:1.5px; color:#1877f2; text-transform:uppercase;");
const TITLE = css("margin:6px 0 0; font-size:18px; font-weight:500; letter-spacing:-0.3px; color:#141416;");
const BODY = css("margin:6px 0 0; font-size:13px; font-weight:300; color:#5b5f66; line-height:1.6;");
const PILL = "flex-shrink:0; display:inline-flex; align-items:center; gap:8px; background:#eaf2fe; color:#1877f2; border:1px solid #d7e7fd; border-radius:999px; box-sizing:border-box; height:46px; padding:0 22px; font-size:14.5px; font-weight:600; line-height:1; white-space:nowrap; cursor:pointer; text-decoration:none;";

function Copy({ eyebrow, title, children, style, row }: { eyebrow: string; title: string; children: ReactNode; style?: CSSProperties; row?: ReactNode }) {
  const text = (
    <div style={{ minWidth: 0 }}>
      <p style={EYEBROW}>{eyebrow}</p>
      <p style={TITLE}>{title}</p>
      <p style={BODY}>{children}</p>
    </div>
  );
  return (
    <div className={row ? "fx-copy-row" : undefined} style={{ ...css("padding:20px 22px 22px; box-sizing:border-box;" + GLASS), ...(row ? css("display:flex; align-items:center; justify-content:space-between; gap:16px;") : {}), ...style }}>
      {text}
      {row}
    </div>
  );
}

const ArrowDown = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M12 5v14" /><path d="M19 12l-7 7-7-7" />
  </svg>
);
const ArrowOut = () => (
  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path d="M7 17L17 7" /><path d="M7 7h10v10" />
  </svg>
);

/** "Unleash the full capabilities of Elia AI": the seven feature cards from the Design artifact. */
export default function FeaturesSection() {
  const meshRef = useRef<HTMLDivElement>(null);

  // Drifting mesh background, same recipe as the design.
  useEffect(() => {
    const el = meshRef.current;
    if (!el) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const paint = (t: number) => {
      const grads = BLOBS.map((b) => {
        const dx = (Math.sin(t * 0.55 + b.p1) - Math.sin(b.p1)) * 14;
        const dy = (Math.sin(t * 0.43 + b.p2) - Math.sin(b.p2)) * 14;
        const stops = b.stops.map((s, i) => `rgba(${b.hex},${OPAC[i]}) ${s}%`).join(", ");
        return `radial-gradient(circle at ${b.baseX + dx}% ${b.baseY + dy}%, ${stops})`;
      });
      el.style.backgroundImage = `${GRAIN}, ${grads.join(", ")}`;
      el.style.backgroundSize = "120px 120px, auto, auto, auto, auto";
      el.style.backgroundBlendMode = "overlay, normal, normal, normal, normal";
    };
    paint(0);
    if (reduce) return;
    const start = performance.now();
    const tick = (now: number) => {
      paint((now - start) / 1000);
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return (
    <section id="features" aria-labelledby="features-heading" style={css("width:100%; position:relative; overflow:hidden; background:#ffffff; padding:90px 4%; box-sizing:border-box; display:flex; flex-direction:column; align-items:center;")}>
      <div ref={meshRef} aria-hidden="true" style={css("position:absolute; inset:0; z-index:0; background-color:#ffffff;")} />
      <h2 id="features-heading" className={`${playfair.className} fx-heading`} style={css("position:relative; z-index:100001; margin:0 0 50px; font-style:italic; font-weight:400; font-size:clamp(26px, 4.5vw, 42px); line-height:1.22; letter-spacing:0px; color:#141416; text-align:center; white-space:nowrap; text-decoration:underline;")}>
        Unleash the full capabilities of Elia{" "}
        <span style={{ position: "relative", display: "inline" }}>
          AI
          <span className="fx-tag" style={css("position:absolute; left:-18px; top:56px; z-index:2; display:block; transform:rotate(-18deg); transform-origin:0 50%; pointer-events:none;")}>
            <span className="fx-tag-swing" style={css("display:block; background:#1877f2; color:#ffffff; font-family:var(--font-poppins), 'Poppins', sans-serif; font-style:normal; font-size:11.5px; font-weight:600; line-height:1.25; letter-spacing:0; text-align:center; text-decoration:none; white-space:nowrap; padding:6px 11px; border-radius:11px 11px 11px 4px; box-shadow:0 6px 16px rgba(24,119,242,0.35), 0 1px 3px rgba(16,24,40,0.2); pointer-events:none;")}>
            I am fully animated,<br />try me out!
            </span>
          </span>
        </span>
      </h2>

      <div className="fx-grid" style={css("position:relative; z-index:100000; width:100%; max-width:1180px; display:grid; grid-template-columns:repeat(6, 1fr); gap:16px;")}>
        {/* Speed: Starter Templates */}
        <div style={css("grid-column:span 2; border-radius:72px 16px 16px 16px;" + CARD)}>
          <div style={css("width:100%; height:340px; flex-shrink:0; background:#eef6fd; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; padding:0 16px; box-sizing:border-box;")}>
            <LetterSwapForward label="Hover me chief!" reverse fontSize="28px" />
            <LetterSwapForward label="{fill in}" fontWeight={700} fontSize="28px" />
            <LetterSwapForward label="Templates" staggerFrom="center" fontFamily="'Courier New', monospace" fontSize="28px" />
            <LetterSwapPingPong label="copy, paste!" staggerFrom="last" fontSize="28px" />
            <LetterSwapPingPong label="Library" staggerFrom="center" fontWeight={700} fontSize="28px" />
          </div>
          <Copy eyebrow="Speed" title="Starter Templates">
            A library of copy-ready prompts and templates for Research, Automation and System Prompts. Use one as is or fill in the blanks, then copy, paste and enter.
          </Copy>
        </div>

        {/* Voice: Dictation */}
        <div style={css("grid-column:span 4; border-radius:16px 72px 16px 16px;" + CARD)}>
          <div style={css("width:100%; height:340px; flex-shrink:0; background:#eef6fd; box-sizing:border-box; overflow:hidden;")}>
            <DictationDemo />
          </div>
          <Copy eyebrow="Voice" title="Dictation" style={{ flex: 1 }}>
            Say your idea instead of typing it. Press the button or use a key combo, speak naturally, and your words land straight in the prompt box, ready for Elia to refine.
          </Copy>
        </div>

        {/* Structure: Prompt Refinement */}
        <div style={css("grid-column:span 6; border-radius:16px 72px 16px 16px;" + CARD)}>
          <div className="fx-stream" style={css("width:100%; height:340px; flex-shrink:0; background:#eef6fd; display:flex; align-items:center; padding:8px 28px; box-sizing:border-box; overflow:hidden;")}>
            <ResponseStream textStream={REFINEMENT_STREAM} fontSize="16px" lineHeight={1.12} color="#1877f2" />
          </div>
          <Copy eyebrow="Structure" title="Prompt Refinement" style={{ flex: 1 }}>
            Elia turns your raw idea into a clear structure: role, task, requirements, examples and format. Using intent detection and guided questioning, she fills in whatever you left out, so the structured draft is complete and nothing is missing before it is handed off to generate the final Master Prompt.
          </Copy>
        </div>

        {/* Perfection: Master Prompts */}
        <div style={css("grid-column:span 6; border-radius:16px;" + CARD)}>
          <div style={css("width:100%; height:460px; flex-shrink:0; position:relative; overflow:hidden; background:#0a0d14;")}>
            <ParticleCanvas />
          </div>
          <Copy
            eyebrow="Perfection"
            title="Master Prompts"
            row={
              <a href="#early" style={css(PILL)}>
                Be the first to use it
                <ArrowDown />
              </a>
            }
          >
            Elia turns the structured draft into one production-ready Master Prompt, built in five layers and reinforced with persistent context memory, self-refinement loops and constraint-guided generation. It is adjusted to suit the AI you are sending it to. Strongest for session starters and deep research prompts.
          </Copy>
        </div>

        {/* Organisation: AI Mastery */}
        <div style={css("grid-column:span 6; border-radius:16px;" + CARD)}>
          <div style={css("position:relative; width:100%; height:340px; flex-shrink:0; overflow:hidden; margin:0; padding:0;")}>
            <div style={css("position:absolute; inset:0; width:100%; height:100%; z-index:1;")}>
              <AiMasterySignIn />
            </div>
            <a href="https://ai-mastery-online.vercel.app/" target="_blank" rel="noopener noreferrer" aria-label="Open AI Mastery" style={css("position:absolute; inset:0; z-index:2; display:block; cursor:pointer;")} />
          </div>
          <Copy
            eyebrow="Organisation"
            title="AI Mastery"
            row={
              <a href="https://ai-mastery-online.vercel.app/" target="_blank" rel="noopener noreferrer" className="fx-pill" style={css(PILL)}>
                Visit AI Mastery
                <ArrowOut />
              </a>
            }
          >
            Your personal galaxy of AI tools, organised into folders: Agents, Automation, Build, Business, Content, Dev Tools, Inspirations, Libraries and Tasks, with subfolders like Web Apps, Mobile Apps and AI Models. Pick an app and your Master Prompt goes straight in.
          </Copy>
        </div>

        {/* Automation: Extension */}
        <div style={css("grid-column:span 3; border-radius:16px 16px 16px 72px;" + CARD)}>
          <ChatDemo />
          <Copy eyebrow="Automation" title="Extension" style={{ position: "relative" }}>
            Using the browser extension, your Master Prompt is pasted automatically into the app you picked. All you have to do is only press Send.
          </Copy>
        </div>

        {/* Personalisation: Models */}
        <div style={css("grid-column:span 3; border-radius:16px 16px 72px 16px;" + CARD)}>
          <div style={css("width:100%; height:340px; flex-shrink:0; position:relative; overflow:hidden; background:#f5f6f8; padding:24px; box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:24px;")}>
            <ModelPicker />
          </div>
          <Copy eyebrow="Personalisation" title="Models" style={{ borderRadius: "0 0 72px 0" }}>
            Choose the model behind your prompt, with thinking and fast options, or even bring your own API key.
          </Copy>
        </div>
      </div>
      <style>{`
        .fx-pill:hover{background:#dcebfd !important}
        /* Phones and narrow screens only: one card per row, nothing clipped. Desktop is untouched. */
        @media (max-width: 900px){
          .fx-heading{white-space:normal !important}
          .fx-tag{left:-70px !important;top:74px !important}
          .fx-heading{margin-bottom:96px !important}
          .fx-grid{grid-template-columns:minmax(0,1fr) !important}
          .fx-grid > div{grid-column:1 / -1 !important;min-width:0}
          .fx-stream{height:auto !important;min-height:340px;padding:20px !important}
          .fx-copy-row{flex-direction:column !important;align-items:flex-start !important}
          .fx-models{transform:translate(0px,-140px) !important}
          .fx-models-panel{display:none !important}
        }
      `}</style>
    </section>
  );
}
