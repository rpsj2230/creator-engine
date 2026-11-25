// How each topic's explainer scenes look, set per pillar in Settings:
// "whiteboard" (handwritten on a white board, the default), "dark" (the bold
// dark boards), or "footage" (no boards: real footage instead). And whether
// running captions show over whiteboard scenes (off by default: the board
// already shows the key words, and two moving texts compete). Pure.

export const VIDEO_STYLE_ACTION = "brand.video_style";
export type BoardStyle = "whiteboard" | "dark" | "footage";
export type VideoStyle = { byPillar: Record<string, BoardStyle>; captionsOnBoards: boolean };

const STYLES: BoardStyle[] = ["whiteboard", "dark", "footage"];
export const isBoardStyle = (v: unknown): v is BoardStyle => STYLES.includes(v as BoardStyle);

export function parseVideoStyle(raw: unknown): VideoStyle {
  const r = (raw ?? {}) as { byPillar?: Record<string, unknown>; captionsOnBoards?: unknown };
  const byPillar: Record<string, BoardStyle> = {};
  for (const [id, style] of Object.entries(r.byPillar ?? {})) if (/^[0-9a-f-]{36}$/i.test(id) && isBoardStyle(style)) byPillar[id] = style;
  return { byPillar, captionsOnBoards: r.captionsOnBoards === true };
}

// A sub-pillar follows its own choice, else its parent's, else the default.
export function boardStyleFor(style: VideoStyle, pillarId: string | null, parentId: string | null = null): BoardStyle {
  return (pillarId && style.byPillar[pillarId]) || (parentId && style.byPillar[parentId]) || "whiteboard";
}

// The time spans of some scenes, in seconds from the start of the video.
export function sceneWindows(seconds: number[], pick: (i: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  seconds.forEach((s, i) => {
    if (pick(i)) out.push([at, at + s]);
    at += s;
  });
  return out;
}

// Removes the running captions that start during the given spans (the title
// card and boards are added afterwards, so they are untouched).
export function dropCaptionsDuring(ass: string, windows: [number, number][]): string {
  if (windows.length === 0) return ass;
  const secs = (t: string) => {
    const [h, m, s] = t.split(":");
    return Number(h) * 3600 + Number(m) * 60 + Number(s);
  };
  return ass
    .split("\n")
    .filter((line) => {
      const m = /^Dialogue: \d+,(\d+:\d{2}:\d{2}\.\d{2}),/.exec(line);
      if (!m) return true;
      const start = secs(m[1]);
      return !windows.some(([a, b]) => start >= a && start < b);
    })
    .join("\n");
}
