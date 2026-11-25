import localFont from "next/font/local";
import { layoutCover, onColor } from "@/lib/media/cover";

// The video style the brand's posts get, drawn with the kit's own colours:
// the cover (and the title that opens each video), and the explainer boards
// used for technical points. A close preview in the page; the real images
// are drawn by the video worker with the same layout and fonts.

const anton = localFont({ src: "../../assets/fonts/Anton-Regular.ttf", display: "swap" });

// libass sizes a font by its whole line height; the em is 0.577 of it.
const EM = 2048 / 3550;
const W = 200;
const k = W / 1080;

function Frame({ background, children, label }: { background: string; children: React.ReactNode; label: string }) {
  return (
    <figure className="m-0">
      <div className="relative overflow-hidden rounded-lg border border-border" style={{ width: W, height: (W * 16) / 9, background }}>
        {children}
      </div>
      <figcaption className="hint mt-1 font-sans text-xs">{label}</figcaption>
    </figure>
  );
}

const grid = "repeating-linear-gradient(0deg, rgba(255,255,255,0.06) 0 1px, transparent 1px 22px), repeating-linear-gradient(90deg, rgba(255,255,255,0.06) 0 1px, transparent 1px 22px)";

export function VideoStylePreview({ accent, text, background }: { accent: string; text: string; background: string }) {
  const layout = layoutCover("What is a vector database", { label: "AI agents" });
  const ink = onColor(accent);
  const shadow = "0 2px 0 #000, 0 0 3px #000";
  return (
    <div className={`${anton.className} flex flex-wrap gap-4`}>
      <Frame background={`radial-gradient(circle at 50% 40%, ${accent}33, transparent 60%), linear-gradient(160deg, #1b2533, #05070b)`} label="Cover and opening title">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-[3px] px-2 text-center uppercase">
          {layout.label && <span style={{ color: accent, fontSize: layout.label.size * EM * k, letterSpacing: 1.2, textShadow: shadow }}>{layout.label.text}</span>}
          {layout.rows.map((r) => (
            <span
              key={r.text}
              className="leading-none"
              style={{
                fontSize: Math.max(8, r.size * EM * k),
                color: r.box ? ink : r.accent.length ? accent : text,
                background: r.box ? accent : undefined,
                padding: r.box ? "2px 6px" : undefined,
                borderRadius: r.box ? 3 : undefined,
                textShadow: r.box ? undefined : shadow,
              }}
            >
              {r.text}
            </span>
          ))}
        </div>
      </Frame>
      <Frame background={`${grid}, ${background}`} label="Board: a number">
        <div className="absolute inset-x-0 top-[22%] flex flex-col items-center gap-1 px-3 text-center">
          <span className="leading-none" style={{ color: accent, fontSize: 64, textShadow: shadow }}>90%</span>
          <span className="h-[3px] w-12 rounded" style={{ background: accent }} />
          <span className="font-sans text-[11px] font-bold" style={{ color: text }}>of first drafts need a human edit</span>
        </div>
      </Frame>
      <Frame background={`${grid}, ${background}`} label="Board: steps">
        <div className="absolute inset-x-0 top-[16%] flex flex-col gap-2 px-3">
          <span className="text-center text-[13px] uppercase tracking-wide" style={{ color: accent }}>How RAG answers</span>
          {["Search your notes", "Pick the best parts", "Answer from them"].map((s, i) => (
            <span key={s} className="flex items-center gap-2 font-sans text-[10.5px] font-bold" style={{ color: text }}>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px]" style={{ background: accent, color: ink, fontFamily: "inherit" }}>
                <span className={anton.className}>{i + 1}</span>
              </span>
              {s}
            </span>
          ))}
        </div>
      </Frame>
      <Frame background={`${grid}, ${background}`} label="Board: comparison">
        <div className="absolute inset-x-0 top-[18%] flex items-start justify-center gap-6 px-2">
          {[
            { title: "Chat answer", fill: "#ffffff", color: "#0b1220", points: ["Replies", "Stops there"] },
            { title: "AI agent", fill: accent, color: ink, points: ["Takes steps", "Uses tools"] },
          ].map((side, i) => (
            <div key={side.title} className="flex flex-1 flex-col items-center gap-1">
              <span className="w-full rounded px-1 py-1 text-center text-[11px] uppercase" style={{ background: side.fill, color: side.color }}>{side.title}</span>
              {side.points.map((p) => (
                <span key={p} className="font-sans text-[9.5px] font-bold" style={{ color: text }}>{p}</span>
              ))}
              {i === 0 && <span className="sr-only">versus</span>}
            </div>
          ))}
        </div>
        <span className="absolute left-1/2 top-[19%] -translate-x-1/2 text-[13px]" style={{ color: accent, textShadow: shadow }}>VS</span>
      </Frame>
    </div>
  );
}
