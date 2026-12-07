"use client";

import { useState } from "react";
import { css } from "@/lib/css";

type Model = {
  id: string;
  label: string;
  tag: string;
  description: string;
  fast: boolean;
  thinking: boolean;
};

const MODELS: Model[] = [
  { id: "sonnet-5-medium", label: "Sonnet 5.5 Medium", tag: "Default", description: "Anthropic's latest Sonnet for writing: clear, natural prose with sharp tone and structure for everyday copy.", fast: false, thinking: false },
  { id: "sonnet-5-high", label: "Sonnet 5.5 High", tag: "Thinking", description: "Sonnet 5.5 with extended thinking for long-form, nuanced writing that needs careful structure and a consistent voice.", fast: false, thinking: false },
  { id: "gpt-5-medium", label: "GPT-6.2 Sol", tag: "Medium", description: "OpenAI's flagship GPT-6.2 at medium effort, balancing speed and depth for polished, versatile copy.", fast: false, thinking: false },
  { id: "gemini-3.1-pro", label: "Gemini 4 Hydrogen", tag: "Thinking", description: "Google's next-gen Gemini 4 with thinking on, built for research-heavy, long-context writing across text, images and docs.", fast: false, thinking: true },
  { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash", tag: "Fast", description: "Google's fastest writing model, tuned for quick, cost-efficient drafts and copy.", fast: true, thinking: false },
];

function mods(m: Model): string[] {
  const arr: string[] = [];
  if (m.tag) arr.push(m.tag);
  if (m.fast && m.tag !== "Fast") arr.push("Fast");
  if (m.thinking && m.tag !== "Thinking") arr.push("Thinking");
  return arr;
}

const MOD_STYLE = css("color:rgba(91,95,102,0.7); font-weight:500; font-size:13px; white-space:nowrap;");

/** Model dropdown demo (Models card). Opens by default, like the design. */
export default function ModelPicker() {
  const [open, setOpen] = useState(true);
  const [selectedId, setSelectedId] = useState("sonnet-5-medium");
  const [hoverId, setHoverId] = useState<string | null>("sonnet-5-medium");

  const selected = MODELS.find((m) => m.id === selectedId) ?? MODELS[0];
  const panel = MODELS.find((m) => m.id === hoverId);

  return (
    <div className="fx-models" style={css("position:relative; display:block; width:260px; transform:translate(-80px, -140px);")}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={css("display:inline-flex; position:absolute; left:0; top:0; align-items:center; gap:8px; min-height:40px; cursor:pointer; padding:8px 12px; border-radius:16px; border:2px solid #eef0f3; background:#eef0f3; transition:background-color 0.2s cubic-bezier(0.2,0,0,1);")}
      >
        <span style={css("display:flex; align-items:baseline; gap:6px; min-width:0;")}>
          <span style={css("color:#141416; font-weight:500; font-size:13px; white-space:nowrap;")}>{selected.label}</span>
        </span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5b5f66" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ opacity: 0.6, flexShrink: 0, transform: open ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.2s cubic-bezier(0.2,0,0,1)" }}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open ? (
        <div style={css("display:flex; align-items:flex-start; gap:8px; position:absolute; top:calc(40px + 8px); left:0; z-index:2;")}>
          <div
            onMouseLeave={() => setHoverId(null)}
            style={css("display:flex; flex-direction:column; gap:2px; width:200px; flex-shrink:0; background:#ffffff; border:2px solid #eef0f3; border-radius:16px; padding:6px; box-shadow:0 8px 30px -8px rgba(8,8,8,0.18), 0 2px 8px -2px rgba(8,8,8,0.08);")}
          >
            {MODELS.map((m) => {
              const active = m.id === selectedId;
              const hovered = m.id === hoverId;
              return (
                <div
                  key={m.id}
                  onMouseEnter={() => setHoverId(m.id)}
                  style={{ ...css("position:relative; display:flex; align-items:center; gap:4px; border-radius:12px; transition:background-color 0.15s cubic-bezier(0.2,0,0,1);"), background: active ? "#f2f4f7" : hovered ? "rgba(91,95,102,0.07)" : "transparent" }}
                >
                  <div onClick={() => setSelectedId(m.id)} style={css("flex:1; min-width:0; display:flex; align-items:center; gap:8px; padding:8px 10px; cursor:pointer;")}>
                    <span style={css("flex:1; min-width:0; display:flex; align-items:baseline; gap:6px; overflow:hidden;")}>
                      <span style={css("color:#141416; font-weight:500; font-size:13px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;")}>{m.label}</span>
                      {mods(m).map((t) => (
                        <span key={t} style={MOD_STYLE}>{t}</span>
                      ))}
                    </span>
                    {active ? (
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#141416" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                        <path d="M20 6L9 17l-5-5" />
                      </svg>
                    ) : null}
                  </div>
                </div>
              );
            })}
            <div style={css("margin-top:2px; border-top:1px solid #eef0f3; padding-top:2px;")}>
              <button
                type="button"
                onMouseEnter={() => setHoverId(null)}
                style={css("width:100%; display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border:none; border-radius:12px; background:transparent; cursor:pointer; font-family:var(--font-poppins), 'Poppins', sans-serif; font-weight:500; font-size:13px; color:#a3a8af; text-align:left;")}
              >
                More models ...
              </button>
            </div>
          </div>

          {panel ? (
            <div className="fx-models-panel" style={css("width:172px; flex-shrink:0; display:flex; flex-direction:column; gap:8px; background:#ffffff; border:2px solid #eef0f3; border-radius:16px; padding:12px; box-shadow:0 8px 30px -8px rgba(8,8,8,0.18), 0 2px 8px -2px rgba(8,8,8,0.08);")}>
              <div style={css("font-size:13px; font-weight:600; color:#141416;")}>{panel.label + (panel.tag ? " " + panel.tag : "")}</div>
              <div style={css("font-size:12px; font-weight:300; color:#5b5f66; line-height:1.45;")}>{panel.description}</div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
