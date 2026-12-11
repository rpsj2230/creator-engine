import type { CSSProperties, ReactNode } from "react";
import type { CoverStyleSpec } from "@/lib/media/cover-style-core";

// A small sketch of a cover style (Settings → Presenter → Cover styles and
// the campaign page): where the owner stands (a plain grey figure, never a
// picture of them), where the words go and which one is the key word, what
// is behind, and the picture's colours. Drawn with the brand's own colours
// when they are known; the real cover is drawn by the worker (cover.ts).
// Used by server and client components alike, so it holds no state.

export type CoverColors = { accent?: string | null; background?: string | null; text?: string | null };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const colour = (value: string | null | undefined, fallback: string) => (value && HEX.test(value.trim()) ? value.trim() : fallback);
const mix = (a: string, share: number, b: string) => `color-mix(in srgb, ${a} ${share}%, ${b})`;

// Text on the accent colour: dark on a light accent, white on a dark one.
function inkOn(accent: string): string {
  const m = /^#([0-9a-f]{6})/i.exec(accent);
  if (!m) return "var(--accent-text)";
  const n = parseInt(m[1], 16);
  const lin = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.4 ? "#0b1220" : "#ffffff";
}

type Palette = { bg: string; accent: string; text: string; ink: string; photo: string; person: string };

function palette(colors: CoverColors, tone: CoverStyleSpec["tone"]): Palette {
  const bg = colour(colors.background, "var(--surface-2)");
  const accent = colour(colors.accent, "var(--accent)");
  const text = colour(colors.text, "var(--text)");
  const base = { bg, accent, text, ink: inkOn(accent) };
  // The picture: a cool scene and a warm grey figure; greys only; or the
  // brand's two colours (dark to the background colour, light to the accent).
  if (tone === "mono") return { ...base, photo: "#4a4a4a", person: "#b4b4b4" };
  if (tone === "duotone") return { ...base, photo: mix(bg, 65, accent), person: mix(accent, 55, "#ffffff") };
  return { ...base, photo: "#5d6b7a", person: "#b9aca0" };
}

// A head-and-shoulders figure in a square box, placed in its parent by
// shares of the parent's width (left, width) and height (bottom).
function Figure({ left, width, bottom, color, style }: { left: number; width: number; bottom: number; color: string; style?: CSSProperties }) {
  return (
    <div className="absolute" style={{ left: `${left}%`, width: `${width}%`, bottom: `${bottom}%`, aspectRatio: "1 / 1", ...style }}>
      <div className="absolute rounded-full" style={{ left: "29%", top: "6%", width: "42%", aspectRatio: "1 / 1", background: color }} />
      <div className="absolute" style={{ left: "42%", top: "40%", width: "16%", height: "16%", background: color }} />
      <div className="absolute" style={{ left: "3%", right: "3%", bottom: 0, height: "48%", background: color, borderRadius: "48% 48% 0 0 / 72% 72% 0 0" }} />
    </div>
  );
}

type Area = { left: number; width: number; top?: number; bottom?: number; align: "center" | "start" };

// Three lines of words; the middle one is the key word, on an accent box or
// in the accent colour. Large lines for the words behind the owner.
function Words({ area, p, keys, big, unit }: { area: Area; p: Palette; keys: CoverStyleSpec["keys"]; big?: boolean; unit: number }) {
  const h = unit * (big ? 0.15 : 0.065);
  const widths = big ? [92, 74, 86] : area.align === "start" ? [94, 70, 82] : [82, 58, 70];
  return (
    <div
      className="absolute flex flex-col"
      style={{ left: `${area.left}%`, width: `${area.width}%`, top: area.top !== undefined ? `${area.top}%` : undefined, bottom: area.bottom !== undefined ? `${area.bottom}%` : undefined, gap: unit * 0.04, alignItems: area.align === "center" ? "center" : "flex-start" }}
    >
      {widths.map((w, i) =>
        i === 1 && keys === "box" ? (
          <div key={i} className="flex items-center justify-center" style={{ width: `${w + 6}%`, height: h * 1.5, background: p.accent, borderRadius: unit * 0.02 }}>
            <div style={{ width: "72%", height: h * 0.6, background: p.ink, borderRadius: 1 }} />
          </div>
        ) : (
          <div key={i} style={{ width: `${w}%`, height: h, background: i === 1 ? p.accent : p.text, borderRadius: 1 }} />
        ),
      )}
    </div>
  );
}

// What shows behind a cut-out, circle or card.
function Backdrop({ spec, p, unit }: { spec: CoverStyleSpec; p: Palette; unit: number }) {
  if (spec.backdrop === "accent") return <div className="absolute inset-0" style={{ background: p.accent }} />;
  if (spec.backdrop === "blur") {
    return (
      <div className="absolute inset-0 overflow-hidden" style={{ background: p.photo }}>
        <Figure left={-15} width={130} bottom={-20} color={p.person} style={{ filter: `blur(${unit * 0.06}px)` }} />
        <div className="absolute inset-0" style={{ background: "rgba(0, 0, 0, 0.4)" }} />
      </div>
    );
  }
  const glow = `radial-gradient(circle at 50% 55%, ${mix(p.accent, 35, "transparent")} 0%, transparent 62%)`;
  if (spec.backdrop === "grid") {
    const line = mix(p.text, 16, "transparent");
    const cell = unit / 8;
    const grid = `repeating-linear-gradient(0deg, ${line} 0 1px, transparent 1px ${cell}px), repeating-linear-gradient(90deg, ${line} 0 1px, transparent 1px ${cell}px)`;
    return <div className="absolute inset-0" style={{ background: `${grid}, ${p.bg}` }} />;
  }
  return <div className="absolute inset-0" style={{ background: `${glow}, ${p.bg}` }} />;
}

// The fade of a full picture into the background colour where the words are.
function fade(words: CoverStyleSpec["words"], side: CoverStyleSpec["side"], bg: string): string {
  if (words === "top") return `linear-gradient(to bottom, ${bg} 0%, ${bg} 18%, transparent 55%)`;
  if (words === "side") return `linear-gradient(${side === "left" ? "to left" : "to right"}, ${bg} 0%, ${bg} 30%, transparent 75%)`;
  return `linear-gradient(to top, ${bg} 0%, ${bg} 22%, transparent 62%)`;
}

const TOP: Area = { left: 8, width: 84, top: 8, align: "center" };
const BOTTOM: Area = { left: 8, width: 84, bottom: 8, align: "center" };
const besideOf = (side: CoverStyleSpec["side"]): Area => (side === "right" ? { left: 6, width: 42, top: 34, align: "start" } : { left: 54, width: 42, top: 34, align: "start" });

// On the accent colour (behind a cut-out, circle or card) the words are
// dark (or white on a dark accent) and the key words white (or the
// background colour), as the real cover draws them.
function onAccent(p: Palette): Palette {
  const key = p.ink === "#ffffff" ? p.bg : "#ffffff";
  return { ...p, text: p.ink, accent: key, ink: key === "#ffffff" ? "#0b1220" : "#ffffff" };
}

function Picture({ spec, p, unit }: { spec: CoverStyleSpec; p: Palette; unit: number }): ReactNode {
  const inked = spec.backdrop === "accent" && (spec.you === "cutout" || spec.you === "circle" || spec.you === "card") ? onAccent(p) : p;
  const words = (area: Area, big = false) => <Words area={area} p={inked} keys={spec.keys} big={big} unit={unit} />;
  const shadow: CSSProperties = { filter: "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45))" };
  const wordsArea = spec.words === "top" ? TOP : spec.words === "bottom" ? BOTTOM : besideOf(spec.side);

  if (spec.you === "photo" || spec.you === "closeup") {
    const close = spec.you === "closeup";
    // The figure fills the picture, its face clear of the words' fade.
    const at = spec.words === "side" ? { left: spec.side === "right" ? 30 : -30, width: 100, bottom: 0 } : { left: spec.side === "left" ? -22 : spec.side === "right" ? 22 : 0, width: 100, bottom: spec.words === "bottom" ? 20 : 0 };
    return (
      <>
        <div className="absolute inset-0" style={{ background: p.photo }} />
        {close ? <Figure left={-35} width={170} bottom={spec.words === "top" ? -27 : -3} color={p.person} /> : <Figure left={at.left} width={at.width} bottom={at.bottom} color={p.person} />}
        <div className="absolute inset-0" style={{ background: fade(spec.words, spec.side, p.bg) }} />
        {words(wordsArea)}
      </>
    );
  }

  if (spec.you === "split") {
    return (
      <>
        <div className="absolute inset-0" style={{ background: p.bg }} />
        <div className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: "62%", background: p.photo }}>
          <Figure left={8} width={84} bottom={0} color={p.person} />
        </div>
        {words({ left: 8, width: 84, top: 69, align: "center" })}
      </>
    );
  }

  if (spec.you === "circle") {
    const top = spec.words === "bottom" ? 12 : 46;
    return (
      <>
        <Backdrop spec={spec} p={p} unit={unit} />
        <div className="absolute overflow-hidden rounded-full" style={{ left: "17%", width: "66%", top: `${top}%`, aspectRatio: "1 / 1", background: p.photo, border: `${Math.max(1.5, unit * 0.035)}px solid ${p.accent}` }}>
          <Figure left={6} width={88} bottom={-8} color={p.person} />
        </div>
        {words(spec.words === "bottom" ? BOTTOM : TOP)}
      </>
    );
  }

  if (spec.you === "card") {
    const top = spec.words === "top" ? 38 : 9;
    return (
      <>
        <Backdrop spec={spec} p={p} unit={unit} />
        <div
          className="absolute overflow-hidden"
          style={{ left: "15%", width: "70%", top: `${top}%`, aspectRatio: "3 / 4", background: p.photo, border: `${Math.max(1.5, unit * 0.03)}px solid #f8fafc`, borderRadius: unit * 0.06, transform: "rotate(-6deg)", boxShadow: "0 2px 6px rgba(0, 0, 0, 0.35)" }}
        >
          <Figure left={5} width={90} bottom={0} color={p.person} />
        </div>
        {words(spec.words === "top" ? TOP : BOTTOM)}
      </>
    );
  }

  // A cut-out standing on the bottom edge.
  if (spec.behind) {
    return (
      <>
        <Backdrop spec={spec} p={p} unit={unit} />
        {words({ left: 4, width: 92, top: 26, align: "center" }, true)}
        <Figure left={0} width={100} bottom={0} color={p.person} style={shadow} />
      </>
    );
  }
  const at = spec.words === "side" ? { left: spec.side === "right" ? 42 : -12, width: 70 } : { left: spec.side === "left" ? -10 : spec.side === "right" ? 26 : 8, width: 84 };
  return (
    <>
      <Backdrop spec={spec} p={p} unit={unit} />
      <Figure left={at.left} width={at.width} bottom={0} color={p.person} style={shadow} />
      {words(wordsArea)}
    </>
  );
}

export function CoverStylePreview({ spec, colors, label, width = 72, dim = false }: { spec: CoverStyleSpec; colors: CoverColors; label: string; width?: number; dim?: boolean }) {
  const p = palette(colors, spec.tone);
  return (
    <div
      role="img"
      aria-label={label}
      className={`relative shrink-0 overflow-hidden rounded-md border border-border ${dim ? "opacity-45 grayscale" : ""}`}
      style={{ width, height: Math.round((width * 16) / 9), background: p.bg }}
    >
      <Picture spec={spec} p={p} unit={width} />
    </div>
  );
}
