"use client";

import { useEffect, useRef, useState } from "react";

// Only one preview plays at a time across the page.
let current: HTMLAudioElement | null = null;

const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

// What went wrong, in words the owner can act on.
function explain(error: unknown, media: MediaError | null): string {
  if (media) {
    if (media.code === 2) return "The recording could not be downloaded. Check your connection and try again.";
    if (media.code === 3) return "This browser could not decode the recording.";
    if (media.code === 4) return "The recording could not be loaded from the server.";
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError") return "The browser blocked the sound. Allow sound for this site (the icon beside the address), then press play again.";
  if (name === "NotSupportedError") return "The recording could not be loaded from the server.";
  if (name === "AbortError") return "";
  return "The recording could not be played in this browser.";
}

// A play button for one track. It does not rely on the browser's own audio
// controls: playback is started directly by the click, the track's length is
// shown, and if it cannot play the reason is written out instead of nothing
// happening. `seconds` is the known length, shown before the track has loaded.
export function MusicPreview({ src, title, seconds }: { src: string; title: string; seconds: number }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(seconds);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const audio = ref.current;
    return () => {
      audio?.pause();
      if (current === audio) current = null;
    };
  }, []);

  const toggle = async () => {
    const audio = ref.current;
    if (!audio) return;
    if (state === "playing" || state === "loading") {
      audio.pause();
      setState("idle");
      return;
    }
    setProblem("");
    if (current && current !== audio) current.pause();
    current = audio;
    setState("loading");
    try {
      await audio.play();
      setState("playing");
    } catch (error) {
      setState("idle");
      setProblem(explain(error, audio.error));
    }
  };

  return (
    <div className="w-full max-w-72">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggle}
          aria-label={state === "idle" ? `Play ${title}` : `Stop ${title}`}
          className="btn-secondary shrink-0 px-3"
        >
          {state === "idle" ? "▶ Play" : state === "loading" ? "Loading…" : "■ Stop"}
        </button>
        <div className="min-w-0 flex-1">
          <div className="h-1.5 overflow-hidden rounded bg-surface-2" aria-hidden="true">
            <div className="h-full bg-accent" style={{ width: `${length > 0 ? Math.min(100, (time / length) * 100) : 0}%` }} />
          </div>
          <p className="mt-1 text-[11px] text-muted" aria-live="polite">
            {clock(time)} / {clock(length)}
          </p>
        </div>
      </div>
      {problem && (
        <p role="alert" className="mt-1 text-xs text-danger">
          {problem}{" "}
          <a href={src} target="_blank" rel="noreferrer" className="font-medium underline">
            Open the recording in a new tab
          </a>
        </p>
      )}
      {/* No controls: the button above drives it. */}
      <audio
        ref={ref}
        src={src}
        preload="none"
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPause={() => setState("idle")}
        onPlaying={() => setState("playing")}
        onEnded={() => {
          setState("idle");
          setTime(0);
        }}
        onError={(e) => {
          setState("idle");
          setProblem(explain(null, e.currentTarget.error));
        }}
      />
    </div>
  );
}
