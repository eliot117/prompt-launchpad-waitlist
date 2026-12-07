import type { CSSProperties } from "react";

/**
 * Turns an inline CSS string (as written in the Design artifact) into a React
 * style object, so the ported markup can stay close to the original.
 */
export function css(input: string): CSSProperties {
  const out: Record<string, string> = {};
  let depth = 0;
  let quote = "";
  let buf = "";
  const parts: string[] = [];
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    } else if (ch === ";" && depth === 0) {
      parts.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim()) parts.push(buf);
  for (const part of parts) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    const rawKey = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!rawKey || !value) continue;
    const key = rawKey.startsWith("--")
      ? rawKey
      : rawKey
          .replace(/^-ms-/, "ms-")
          .replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
    out[key.startsWith("Webkit") || key.startsWith("ms") ? key : key] = value;
  }
  return out as CSSProperties;
}
