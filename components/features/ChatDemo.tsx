"use client";

import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type MouseEvent } from "react";
import { css } from "@/lib/css";
import ToolCallsSection from "./ToolCallsSection";

type Attachment = { id: string; content: string };
type ToolId = "createImage" | "searchWeb" | "writeCode" | "deepResearch" | "thinkLonger";
type Phase = "idle" | "out" | "tools" | "toolsOut" | "in";

const DEMO_CONTENT =
  "# Weekly sync wrap-up\n\nClose out this week\u2019s sync and line up next steps for the team.\n\n## Tasks\n\n- Email the weekly sync notes to team@company.com\n- Book a 45m product review for tomorrow at 2 PM\n- Run a code analysis on the repo and flag any improvements\n- Hand scheduling follow-ups to the scheduling assistant";
const demoAttachments = (): Attachment[] => [{ id: "catt-demo", content: DEMO_CONTENT }];

const TOOL_NAMES: Record<ToolId, string> = {
  createImage: "Image",
  searchWeb: "Search",
  writeCode: "Write",
  deepResearch: "Deep Search",
  thinkLonger: "Think",
};

function deriveTitle(content: string) {
  const first = content.split("\n").map((l) => l.trim()).find(Boolean) || "Pasted text";
  const clean = first.replace(/^#{1,6}\s+/, "").replace(/^[-*+]\s+/, "").trim() || "Pasted text";
  return clean.length > 40 ? clean.slice(0, 39).trimEnd() + "\u2026" : clean;
}

function derivePreview(content: string) {
  const lines = content.split("\n");
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  i++;
  while (i < lines.length && !lines[i].trim()) i++;
  const rest = lines.slice(i).join("\n").trim();
  return rest || content.trim();
}

const POPPINS = "var(--font-poppins), 'Poppins', sans-serif";
const MENU_ITEM = css("display:flex; align-items:center; gap:10px; padding:9px 10px; border-radius:10px; cursor:pointer; font-size:14px; color:#141416;");
const ICON = { flexShrink: 0 } as const;

const Svg = ({ size = 16, stroke = "#141416", children }: { size?: number; stroke?: string; children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={ICON}>
    {children}
  </svg>
);
const ImageIcon = (p: { size?: number; stroke?: string }) => (
  <Svg {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="M21 15l-5-5L5 21" /></Svg>
);
const GlobeIcon = (p: { size?: number; stroke?: string }) => (
  <Svg {...p}><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></Svg>
);
const PenIcon = (p: { size?: number; stroke?: string }) => (
  <Svg {...p}><path d="M17 3l4 4L7.5 20.5 2 22l1.5-5.5Z" /></Svg>
);
const SearchIcon = (p: { size?: number; stroke?: string }) => (
  <Svg {...p}><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></Svg>
);
const BulbIcon = (p: { size?: number; stroke?: string }) => (
  <Svg {...p}><circle cx="12" cy="10" r="5" /><path d="M10 18h4" /><path d="M11 21h2" /></Svg>
);

/** The chat-composer demo (Extension card): type or paste, press send, tool calls play out. */
export default function ChatDemo() {
  const [value, setValue] = useState("");
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>(demoAttachments);
  const [phase, setPhase] = useState<Phase>("idle");
  const [toolsRevealed, setToolsRevealed] = useState(1);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [selectedTool, setSelectedTool] = useState<ToolId | null>(null);
  const [micOn, setMicOn] = useState(false);
  const [openAttId, setOpenAttId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const attCount = useRef(0);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  const later = (fn: () => void, ms: number) => {
    timers.current.push(setTimeout(fn, ms));
  };

  const onInput = (e: ChangeEvent<HTMLTextAreaElement>) => {
    setValue(e.target.value);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (node) {
        node.style.height = "auto";
        node.style.height = Math.min(node.scrollHeight, 120) + "px";
      }
    });
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text) return;
    const isLong = text.length >= 320 || text.split("\n").length >= 8;
    if (!isLong || attachments.length >= 4) return;
    e.preventDefault();
    attCount.current += 1;
    const id = "catt-" + attCount.current;
    setAttachments((a) => [...a, { id, content: text }]);
  };

  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files && e.target.files[0];
    if (file && file.type.startsWith("image/")) {
      const reader = new FileReader();
      reader.onloadend = () => setImagePreview(typeof reader.result === "string" ? reader.result : null);
      reader.readAsDataURL(file);
    }
    e.target.value = "";
  };

  const removeAttachment = (id: string) => {
    setAttachments((a) => a.filter((x) => x.id !== id));
    setOpenAttId((cur) => (cur === id ? null : cur));
  };

  const openAttachment = (id: string) => {
    const att = attachments.find((a) => a.id === id);
    setOpenAttId(id);
    setDraft(att ? att.content : "");
  };

  const saveAttachment = () => {
    const id = openAttId;
    setAttachments((a) => a.map((x) => (x.id === id ? { ...x, content: draft } : x)));
    setOpenAttId(null);
  };

  const sendDisabled = !(value.trim().length > 0 || imagePreview || attachments.length > 0);

  const runTools = () => {
    // 1) composer fades out  2) tool calls appear one by one  3) hold  4) fade back to the start
    setPhase("out");
    setToolsOpen(false);
    const step = 950;
    later(() => {
      setPhase("tools");
      setToolsRevealed(1);
    }, 480);
    [2, 3, 4].forEach((n, i) => later(() => setToolsRevealed(n), 480 + step * (i + 1)));
    const end = 480 + step * 3 + 2600;
    later(() => setPhase("toolsOut"), end);
    later(() => {
      setPhase("in");
      setToolsRevealed(1);
      setValue("");
      setImagePreview(null);
      setSelectedTool(null);
      setAttachments(demoAttachments());
      const node = textareaRef.current;
      if (node) node.style.height = "auto";
    }, end + 480);
    later(() => setPhase("idle"), end + 540);
  };

  const send = () => {
    if (phase !== "idle" || sendDisabled) return;
    runTools();
  };

  const pickTool = (id: ToolId) => {
    setSelectedTool(id);
    setToolsOpen(false);
  };

  const showTools = phase === "tools" || phase === "toolsOut";
  const openAtt = openAttId ? attachments.find((a) => a.id === openAttId) : null;
  const stop = (e: MouseEvent) => e.stopPropagation();

  return (
    <>
      <style>{`.fx-hover:hover{background:#eef0f3 !important}.fx-hover-blue:hover{background:#eaf2fe !important}.fx-hover-menu:hover{background:#f5f6f8 !important}`}</style>
      <div style={css("width:100%; min-height:340px; flex-shrink:0; position:relative; overflow:visible; background:#f5f6f8; padding:24px; box-sizing:border-box; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:20px;")}>
        {showTools ? (
          <div style={{ ...css("position:absolute; inset:0; display:flex; align-items:center; justify-content:center; padding:24px; box-sizing:border-box; transition:opacity 0.6s ease; z-index:3;"), opacity: phase === "tools" ? 1 : 0 }}>
            <ToolCallsSection revealed={toolsRevealed} />
          </div>
        ) : null}
        <div style={{ ...css("display:flex; flex-direction:column; align-items:center; gap:20px; width:100%; transition:opacity 0.6s ease;"), opacity: phase === "idle" ? 1 : 0, pointerEvents: phase === "idle" ? "auto" : "none", fontFamily: POPPINS }}>
          <p style={css("margin:0; font-size:21px; font-weight:500; letter-spacing:-0.3px; color:#141416; text-align:center;")}>How Can I Help You</p>
          <div style={css("position:relative; width:100%; max-width:460px;")}>
            {imagePreview ? (
              <div style={css("position:relative; margin-bottom:8px; width:56px;")}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={imagePreview} alt="Attached preview" style={css("width:56px; height:56px; border-radius:14px; object-fit:cover; display:block;")} />
                <button type="button" aria-label="Remove image" onClick={() => setImagePreview(null)} style={css("position:absolute; right:-6px; top:-6px; display:flex; align-items:center; justify-content:center; width:20px; height:20px; border-radius:999px; background:rgba(255,255,255,0.95); border:1px solid rgba(0,0,0,0.08); cursor:pointer; padding:0; box-shadow:0 1px 3px rgba(16,24,40,0.15);")}>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#141416" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18" /><path d="M6 6l12 12" /></svg>
                </button>
              </div>
            ) : null}

            <div style={css("border-radius:28px; border:1px solid rgba(0,0,0,0.1); background:#ffffff; padding:8px; box-shadow:0 1px 2px rgba(16,24,40,0.05); display:flex; flex-direction:column;")}>
              {attachments.map((att) => (
                <div key={att.id} role="button" tabIndex={0} onClick={() => openAttachment(att.id)} onKeyDown={(e) => { if (e.key === "Enter") openAttachment(att.id); }} style={css("position:relative; height:82px; width:100%; margin-bottom:8px; display:flex; flex-direction:column; overflow:hidden; border-radius:16px; border:1px solid rgba(0,0,0,0.1); background:#ffffff; padding:10px 14px; box-sizing:border-box; cursor:pointer;")}>
                  <span style={css("width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:14px; font-weight:600; letter-spacing:-0.01em; color:#0a0a0a;")}>{deriveTitle(att.content)}</span>
                  <span style={css("margin-top:3px; flex:1; overflow:hidden; white-space:pre-wrap; word-break:break-word; font-size:12px; line-height:1.5; color:#71717a; -webkit-mask-image:linear-gradient(to bottom, #000 45%, transparent 100%); mask-image:linear-gradient(to bottom, #000 45%, transparent 100%);")}>{derivePreview(att.content)}</span>
                </div>
              ))}

              <textarea ref={textareaRef} rows={1} value={value} onChange={onInput} onPaste={onPaste} placeholder="Message..." aria-label="Message" style={css("width:100%; resize:none; border:none; background:transparent; padding:11px 8px; font-family:var(--font-poppins), 'Poppins', sans-serif; font-size:15px; letter-spacing:-0.01em; color:#141416; outline:none; min-height:24px; max-height:120px; box-sizing:border-box;")} />
              <input type="file" ref={fileRef} onChange={onFile} accept="image/*" style={{ display: "none" }} />

              <div style={css("display:flex; align-items:center; gap:4px; padding:2px 4px 2px 6px;")}>
                <button type="button" aria-label="Attach an image" onClick={() => fileRef.current?.click()} className="fx-hover" style={css("display:flex; align-items:center; justify-content:center; width:32px; height:32px; border-radius:999px; border:none; background:transparent; cursor:pointer; color:#141416; padding:0;")}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>
                </button>

                <div style={{ position: "relative" }}>
                  <button type="button" onClick={() => setToolsOpen((o) => !o)} aria-expanded={toolsOpen} className="fx-hover" style={css("display:flex; align-items:center; gap:6px; height:32px; padding:0 10px; border-radius:999px; border:none; background:transparent; cursor:pointer; font-size:13px; color:#141416; font-family:var(--font-poppins), 'Poppins', sans-serif;")}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 7h-9" /><path d="M14 17H5" /><circle cx="17" cy="17" r="3" /><circle cx="7" cy="7" r="3" /></svg>
                    <span>Tools</span>
                  </button>

                  {toolsOpen ? (
                    <div style={css("position:absolute; bottom:calc(100% + 8px); left:0; width:216px; background:#ffffff; border-radius:16px; padding:8px; box-shadow:0 12px 40px rgba(16,24,40,0.18), 0 2px 8px rgba(16,24,40,0.08); z-index:20;")}>
                      <div role="button" tabIndex={0} className="fx-hover-menu" onClick={() => pickTool("createImage")} style={MENU_ITEM}><ImageIcon /><span style={{ flex: 1 }}>Create an image</span></div>
                      <div role="button" tabIndex={0} className="fx-hover-menu" onClick={() => pickTool("searchWeb")} style={MENU_ITEM}><GlobeIcon /><span style={{ flex: 1 }}>Search the web</span></div>
                      <div role="button" tabIndex={0} className="fx-hover-menu" onClick={() => pickTool("writeCode")} style={MENU_ITEM}><PenIcon /><span style={{ flex: 1 }}>Write or code</span></div>
                      <div role="button" tabIndex={0} className="fx-hover-menu" onClick={() => pickTool("deepResearch")} style={MENU_ITEM}><SearchIcon /><span style={{ flex: 1 }}>Run deep research</span><span style={css("font-size:11px; color:#a1a1aa;")}>5 left</span></div>
                      <div role="button" tabIndex={0} className="fx-hover-menu" onClick={() => pickTool("thinkLonger")} style={MENU_ITEM}><BulbIcon /><span style={{ flex: 1 }}>Think for longer</span></div>
                    </div>
                  ) : null}
                </div>

                {selectedTool ? (
                  <>
                    <div style={css("width:1px; height:16px; background:#e6e8eb; margin:0 2px;")} />
                    <button type="button" onClick={() => setSelectedTool(null)} className="fx-hover-blue" style={css("display:flex; align-items:center; gap:6px; height:32px; padding:0 10px; border-radius:999px; border:none; background:transparent; cursor:pointer; font-size:13px; color:#1877f2; font-family:var(--font-poppins), 'Poppins', sans-serif;")}>
                      {selectedTool === "createImage" ? <ImageIcon size={14} stroke="#1877f2" /> : null}
                      {selectedTool === "searchWeb" ? <GlobeIcon size={14} stroke="#1877f2" /> : null}
                      {selectedTool === "writeCode" ? <PenIcon size={14} stroke="#1877f2" /> : null}
                      {selectedTool === "deepResearch" ? <SearchIcon size={14} stroke="#1877f2" /> : null}
                      {selectedTool === "thinkLonger" ? <BulbIcon size={14} stroke="#1877f2" /> : null}
                      <span>{TOOL_NAMES[selectedTool]}</span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M18 6L6 18" /><path d="M6 6l12 12" /></svg>
                    </button>
                  </>
                ) : null}

                <div style={css("margin-left:auto; display:flex; align-items:center; gap:6px;")}>
                  <button type="button" aria-label="Voice input" aria-pressed={micOn} onClick={() => setMicOn((m) => !m)} style={{ ...css("display:flex; align-items:center; justify-content:center; width:32px; height:32px; border-radius:999px; border:none; cursor:pointer; padding:0;"), background: micOn ? "#fee2e2" : "transparent", color: micOn ? "#ef4444" : "#141416" }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" y1="19" x2="12" y2="23" /></svg>
                  </button>
                  <button type="button" aria-label="Send" onClick={send} disabled={sendDisabled} style={{ ...css("display:flex; align-items:center; justify-content:center; width:32px; height:32px; border-radius:999px; border:none; cursor:pointer; color:#ffffff; padding:0;"), background: sendDisabled ? "#c7c9cc" : "#0a0a0a" }}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5" /><path d="M5 12l7-7 7 7" /></svg>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {openAttId ? (
        <div onClick={() => setOpenAttId(null)} style={css("position:fixed; inset:0; background:rgba(10,10,10,0.55); z-index:9998; display:flex; align-items:center; justify-content:center; padding:24px; box-sizing:border-box;")}>
          <div role="dialog" aria-modal="true" onClick={stop} style={css("width:100%; max-width:520px; max-height:80vh; background:#ffffff; border-radius:24px; padding:22px 24px; box-sizing:border-box; box-shadow:0 24px 60px rgba(16,24,40,0.3); display:flex; flex-direction:column; z-index:9999;")}>
            <div style={css("display:flex; align-items:baseline; justify-content:space-between; gap:16px;")}>
              <span style={css("font-size:18px; font-weight:600; letter-spacing:-0.01em; color:#0a0a0a;")}>{openAtt ? deriveTitle(openAtt.content) : "Pasted text"}</span>
              <span style={css("flex-shrink:0; font-size:13px; color:#8a8f98;")}>{draft.length + (draft.length === 1 ? " character" : " characters")}</span>
            </div>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit pasted text" style={css("margin-top:16px; flex:1; min-height:240px; max-height:45vh; resize:none; border:none; background:transparent; outline:none; font-family:ui-monospace,monospace; font-size:14px; line-height:1.7; color:#141416;")} />
            <div style={css("margin-top:16px; display:flex; align-items:center; justify-content:space-between;")}>
              <button type="button" onClick={() => openAttId && removeAttachment(openAttId)} style={css("border:none; background:transparent; cursor:pointer; font-size:14px; color:#8a8f98; padding:0;")}>Remove</button>
              <button type="button" onClick={saveAttachment} style={css("border:none; background:#1877f2; color:#ffffff; border-radius:999px; padding:9px 20px; font-size:14px; font-weight:600; cursor:pointer;")}>Save</button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
