"use client";

import { useEffect, useRef } from "react";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const MIX_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ01<>{}[]/\\+*=".split("");
const LINK_DIST = 130;
const MOUSE_DIST = 160;

type Node = { x: number; y: number; vy: number; char: string };

/** Drifting letters that link up and scramble near the cursor (Master Prompts card). */
export default function ParticleCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let nodes: Node[] = [];
    const mouse = { x: -9999, y: -9999 };
    let raf = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      w = rect.width;
      h = rect.height;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const spawn = () => {
      nodes = Array.from({ length: 55 }).map(() => ({
        x: Math.random() * w,
        y: Math.random() * h,
        vy: Math.random() * 0.35 + 0.08,
        char: LETTERS[Math.floor(Math.random() * LETTERS.length)],
      }));
    };
    const onResize = () => {
      resize();
      spawn();
    };
    resize();
    spawn();
    window.addEventListener("resize", onResize);

    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.font = "11px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 0.6;
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < LINK_DIST) {
            ctx.strokeStyle = `rgba(120,140,170,${0.12 * (1 - d / LINK_DIST)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }
      nodes.forEach((n) => {
        n.y -= n.vy;
        if (n.y < -10) {
          n.y = h + 10;
          n.x = Math.random() * w;
        }
        const dist = Math.hypot(mouse.x - n.x, mouse.y - n.y);
        const near = dist < MOUSE_DIST;
        if (near && Math.random() > 0.4) n.char = MIX_CHARS[Math.floor(Math.random() * MIX_CHARS.length)];
        if (near) {
          ctx.strokeStyle = `rgba(91,157,255,${0.45 * (1 - dist / MOUSE_DIST)})`;
          ctx.beginPath();
          ctx.moveTo(n.x, n.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.stroke();
        }
        ctx.fillStyle = near ? "#5b9dff" : "rgba(160,170,190,0.45)";
        ctx.fillText(n.char, n.x, n.y);
      });
      raf = window.requestAnimationFrame(draw);
    };
    draw();

    const onMove = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left;
      mouse.y = e.clientY - r.top;
    };
    const onLeave = () => {
      mouse.x = -9999;
      mouse.y = -9999;
    };
    canvas.addEventListener("mousemove", onMove);
    canvas.addEventListener("mouseleave", onLeave);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      canvas.removeEventListener("mousemove", onMove);
      canvas.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", display: "block" }}
    />
  );
}
