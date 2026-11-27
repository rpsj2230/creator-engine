// A long video's chapters for its YouTube description ("0:00 Intro", then
// each chapter's start time and title), worked out from the scene plan: each
// scene's real length (from the recorded voice) and its chapter mark. YouTube
// shows chapters only with at least three timestamps, starting at 0:00, each
// at least 10 seconds apart; otherwise nothing is added. Pure: tested directly.

export type ChapterScene = { seconds?: unknown; chapter?: unknown };

const stamp = (seconds: number) => {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};

export function youtubeChapters(scenes: ChapterScene[]): string {
  const marks: { at: number; title: string }[] = [{ at: 0, title: "Intro" }];
  let t = 0;
  for (const scene of scenes) {
    const title = typeof scene.chapter === "string" ? scene.chapter.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    if (title) {
      // The first chapter at the very start replaces "Intro".
      if (t < 1 && marks.length === 1) marks[0] = { at: 0, title };
      else if (t - marks[marks.length - 1].at >= 10) marks.push({ at: t, title });
    }
    const n = Number(scene.seconds);
    t += Number.isFinite(n) && n > 0 ? n : 0;
  }
  if (marks.length < 3) return "";
  return ["Chapters", ...marks.map((m) => `${stamp(m.at)} ${m.title}`)].join("\n");
}
