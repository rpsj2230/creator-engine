import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { coverScale, fitFont, topicLines, type CoverSpec, type CoverText, type CoverTheme } from "./covers";

// Draws one cover image. The picture is built from boxes and text and turned
// into a PNG on the server, so it needs no design tool and no video software.
// The fonts are the ones bundled with the app (assets/fonts).

type Font = { name: string; data: Buffer; weight: 400 | 700; style: "normal" };
let fontsLoading: Promise<Font[]> | null = null;
function fonts(): Promise<Font[]> {
  fontsLoading ??= (async () => {
    const dir = join(process.cwd(), "assets", "fonts");
    const [bold, regular, hindiBold, hindiRegular] = await Promise.all([
      readFile(join(dir, "Inter-Bold.otf")),
      readFile(join(dir, "Inter-Regular.otf")),
      readFile(join(dir, "NotoSansDevanagari-Bold.ttf")),
      readFile(join(dir, "NotoSansDevanagari-Regular.ttf")),
    ]);
    return [
      { name: "Inter", data: bold, weight: 700, style: "normal" },
      { name: "Inter", data: regular, weight: 400, style: "normal" },
      { name: "Noto Sans Devanagari", data: hindiBold, weight: 700, style: "normal" },
      { name: "Noto Sans Devanagari", data: hindiRegular, weight: 400, style: "normal" },
    ];
  })();
  return fontsLoading;
}

const FAMILY = "Inter, Noto Sans Devanagari";

type Draw = { spec: CoverSpec; theme: CoverTheme; text: CoverText; logo: string | null; topic?: string | null };

// A circle: used for the soft light, the faint rings and the logo's disc.
function circle(cx: number, cy: number, r: number, style: Record<string, string | number>, key?: string) {
  return <div key={key} style={{ position: "absolute", left: Math.round(cx - r), top: Math.round(cy - r), width: Math.round(r * 2), height: Math.round(r * 2), borderRadius: Math.round(r), display: "flex", ...style }} />;
}

// The background every cover shares: the two-colour wash, a soft light, and
// faint rings that echo a round logo. It fills the parts of the image some
// devices crop away, so those parts never look empty.
function backdrop({ spec, theme }: Draw, at: { x: number; y: number } = { x: 0.86, y: 0.5 }) {
  const { width: w, height: h } = spec;
  const cx = w * at.x;
  const cy = h * at.y;
  const stroke = Math.max(2, Math.round(h * 0.004));
  return [
    // The soft light is one layer the size of the whole image, so no edge of it can show.
    <div key="glow" style={{ position: "absolute", left: 0, top: 0, width: w, height: h, display: "flex", backgroundImage: `radial-gradient(circle at ${Math.round(at.x * 100)}% ${Math.round(at.y * 100)}%, ${theme.glow} 0%, rgba(0, 0, 0, 0) ${Math.round(Math.min(70, (h * 0.95 * 100) / Math.max(w, h)))}%)` }} />,
    ...[0.34, 0.54, 0.76].map((share, i) => circle(cx, cy, h * share, { border: `${stroke}px solid ${theme.ring}`, opacity: 1 - i * 0.25 }, `ring-${i}`)),
    ...[0.3, 0.48].map((share, i) => circle(w * 0.05, h * 0.92, h * share, { border: `${stroke}px solid ${theme.ring}`, opacity: 0.7 - i * 0.25 }, `left-ring-${i}`)),
  ];
}

// The logo on its dark disc, or the brand's initials when there is no logo.
function mark(size: number, theme: CoverTheme, logo: string | null, name: string, edge = 0) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 3).map((word) => word[0]?.toUpperCase() ?? "").join("");
  return (
    <div style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.disc, border: edge > 0 ? `${edge}px solid ${theme.discEdge}` : "none", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
        <img src={logo} width={Math.round(size * 0.98)} height={Math.round(size * 0.98)} style={{ objectFit: "contain" }} />
      ) : (
        <div style={{ display: "flex", fontSize: Math.round(size * 0.34), fontWeight: 700, color: "#ffffff", letterSpacing: -1 }}>{initials}</div>
      )}
    </div>
  );
}

function wide(draw: Draw) {
  const { spec, theme, text, logo } = draw;
  const u = coverScale(spec);
  const px = (n: number) => Math.round(n * u);
  const disc = px(300);
  const gap = px(64);
  const room = spec.safe.w - disc - gap;
  const nameSize = fitFont(text.name, px(112), room);
  const lineSize = text.line.length > 58 ? px(32) : px(38);
  const chipSize = fitFont(text.topics.join("  "), px(27), room - text.topics.length * px(52) - Math.max(0, text.topics.length - 1) * px(14), 0.6);
  const foot = [text.handle, text.note].filter(Boolean);
  return (
    <div style={{ width: spec.width, height: spec.height, display: "flex", position: "relative", backgroundImage: `linear-gradient(118deg, ${theme.bg} 0%, ${theme.bg} 42%, ${theme.bg2} 100%)`, fontFamily: FAMILY, overflow: "hidden" }}>
      {backdrop(draw)}
      <div style={{ position: "absolute", left: spec.safe.x, top: spec.safe.y, width: spec.safe.w, height: spec.safe.h, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          {mark(disc, theme, logo, text.name)}
          <div style={{ display: "flex", flexDirection: "column", marginLeft: gap, maxWidth: room }}>
            <div style={{ display: "flex", fontSize: nameSize, fontWeight: 700, color: theme.text, letterSpacing: -Math.round(nameSize * 0.025), lineHeight: 1.05 }}>{text.name}</div>
            <div style={{ display: "flex", width: px(96), height: Math.max(4, px(8)), borderRadius: px(4), backgroundColor: theme.accent, marginTop: px(20) }} />
            {text.line ? <div style={{ display: "flex", fontSize: lineSize, fontWeight: 400, color: theme.muted, marginTop: px(18), lineHeight: 1.25 }}>{text.line}</div> : null}
            {text.topics.length > 0 ? (
              <div style={{ display: "flex", alignItems: "center", marginTop: px(24) }}>
                {text.topics.map((topic, index) => (
                  <div key={topic} style={{ display: "flex", fontSize: chipSize, fontWeight: 700, color: theme.text, backgroundColor: theme.chipFill, border: `${Math.max(2, px(2))}px solid ${theme.chipEdge}`, borderRadius: px(40), padding: `${px(9)}px ${px(24)}px`, marginLeft: index === 0 ? 0 : px(14) }}>
                    {topic}
                  </div>
                ))}
              </div>
            ) : null}
            {foot.length > 0 ? (
              <div style={{ display: "flex", alignItems: "center", marginTop: px(20), fontSize: px(28), fontWeight: 700, color: theme.accent }}>
                {foot.map((part, index) => (
                  <div key={part} style={{ display: "flex", alignItems: "center" }}>
                    {index > 0 ? <div style={{ display: "flex", width: px(8), height: px(8), borderRadius: px(4), backgroundColor: theme.accent, margin: `0 ${px(16)}px`, opacity: 0.7 }} /> : null}
                    <div style={{ display: "flex", fontWeight: index === 0 ? 700 : 400, color: index === 0 ? theme.accent : theme.muted }}>{part}</div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// A profile picture (and the small logo for Google): the mark alone, large,
// on the brand's colour. Services crop it to a circle.
function markOnly(draw: Draw) {
  const { spec, theme, text, logo } = draw;
  const side = Math.min(spec.width, spec.height);
  return (
    <div style={{ width: spec.width, height: spec.height, display: "flex", position: "relative", alignItems: "center", justifyContent: "center", backgroundImage: `linear-gradient(135deg, ${theme.bg} 0%, ${theme.bg2} 100%)`, fontFamily: FAMILY, overflow: "hidden" }}>
      {side >= 400 ? <div style={{ position: "absolute", left: 0, top: 0, width: spec.width, height: spec.height, display: "flex", backgroundImage: `radial-gradient(circle at 50% 50%, ${theme.glow} 0%, rgba(0, 0, 0, 0) 62%)` }} /> : null}
      {mark(Math.round(side * 0.84), theme, logo, text.name, side >= 400 ? Math.round(side * 0.008) : 0)}
    </div>
  );
}

// An Instagram highlight cover. Instagram shows only the circle in the
// middle, so the mark, or a topic's name, sits there.
function highlight(draw: Draw) {
  const { spec, theme, text, logo, topic } = draw;
  const disc = Math.round(spec.safe.w * 0.92);
  const lines = topic ? topicLines(topic) : [];
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
  // As large as the circle allows: Instagram shows a highlight cover very small.
  const size = fitFont(longest, Math.round(disc * (lines.length > 1 ? 0.19 : 0.23)), disc * 0.78, 0.45);
  return (
    <div style={{ width: spec.width, height: spec.height, display: "flex", position: "relative", alignItems: "center", justifyContent: "center", backgroundImage: `linear-gradient(160deg, ${theme.bg} 0%, ${theme.bg2} 100%)`, fontFamily: FAMILY, overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: spec.width, height: spec.height, display: "flex", backgroundImage: `radial-gradient(circle at 50% 50%, ${theme.glow} 0%, rgba(0, 0, 0, 0) 48%)` }} />
      {[0.44, 0.6, 0.78].map((share, i) => circle(spec.width * 0.5, spec.height * 0.5, spec.width * share, { border: `4px solid ${theme.ring}`, opacity: 0.9 - i * 0.25 }, `ring-${i}`))}
      {lines.length > 0 ? (
        <div style={{ width: disc, height: disc, borderRadius: disc / 2, backgroundColor: theme.disc, border: `10px solid ${theme.discEdge}`, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          {lines.map((line) => (
            <div key={line} style={{ display: "flex", fontSize: size, fontWeight: 700, color: "#ffffff", letterSpacing: -2, lineHeight: 1.12 }}>
              {line}
            </div>
          ))}
        </div>
      ) : (
        mark(disc, theme, logo, text.name, 10)
      )}
    </div>
  );
}

export async function renderCover(draw: Draw, headers: Record<string, string> = {}): Promise<ImageResponse> {
  const picture = draw.spec.layout === "wide" ? wide(draw) : draw.spec.layout === "highlight" ? highlight(draw) : markOnly(draw);
  return new ImageResponse(picture, { width: draw.spec.width, height: draw.spec.height, fonts: await fonts(), headers });
}
