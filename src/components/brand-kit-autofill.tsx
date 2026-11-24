"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { autofillBrandKit, saveLogoVariant } from "@/app/brand-kit-actions";
import { analyseLogo, planVariants, recolour, visibleBounds } from "@/lib/media/logo-pixels";

const MAX_SIDE = 1400;
const hexToRgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Your logo could not be opened."));
    img.src = url;
  });
}

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the logo.");
  return [canvas, ctx];
}

// Fills in the rest of the Brand Kit for the owner: the missing brand text and
// colours (worked out from the brand's own details), and the logo versions
// (drawn from the owner's own logo). Shows each step as it happens.
export function BrandKitAutofill({
  logoAssetId,
  darkColour,
  missing,
  have,
}: {
  // The transparent watermark if there is one, otherwise the logo.
  logoAssetId: string | null;
  // The colour for the dark copy of the logo.
  darkColour: string;
  // How many parts of the kit are still empty.
  missing: number;
  have: { onDark: boolean; onLight: boolean; icon: boolean };
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const say = (line: string) => setSteps((s) => [...s, line]);

  const run = async () => {
    setBusy(true);
    setSteps([]);
    try {
      say("Writing the missing parts from your brand's details…");
      const text = await autofillBrandKit();
      if (!text.ok) say(`Could not fill in the text: ${text.error}`);
      else say(text.filled.length > 0 ? `Filled in: ${text.filled.join(", ")}.` : "The text and colours were already complete.");

      if (!logoAssetId) {
        say("No logo is chosen yet, so the logo versions were not made. Choose your logo above, save, and press this again.");
      } else if (have.onDark && have.onLight && have.icon) {
        say("The logo versions were already set.");
      } else {
        say("Looking at your logo…");
        const img = await loadImage(`/api/media/${logoAssetId}`);
        const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const [source, sctx] = canvasOf(w, h);
        sctx.drawImage(img, 0, 0, w, h);
        const pixels = sctx.getImageData(0, 0, w, h);
        const plan = planVariants(analyseLogo(pixels.data));
        say(plan.note);

        const drawn = (colour: [number, number, number]) => {
          const [canvas, ctx] = canvasOf(w, h);
          ctx.putImageData(new ImageData(new Uint8ClampedArray(recolour(pixels.data, colour)), w, h), 0, 0);
          return canvas.toDataURL("image/png");
        };
        const set = async (kind: "onDark" | "onLight" | "icon", action: "make" | "same" | "skip", make: () => string) => {
          if (have[kind] || action === "skip") return;
          const result = action === "same" ? await saveLogoVariant({ kind, assetId: logoAssetId }) : await saveLogoVariant({ kind, png: make() });
          if (!result.ok) say(`Could not set the ${kind === "icon" ? "icon" : kind === "onDark" ? "logo for dark backgrounds" : "logo for light backgrounds"}: ${result.error}`);
        };
        await set("onDark", plan.onDark, () => drawn([255, 255, 255]));
        await set("onLight", plan.onLight, () => drawn(hexToRgb(darkColour)));
        await set("icon", plan.icon, () => {
          // A square version: the logo trimmed to its edges and centred with room around it.
          const box = visibleBounds(pixels.data, w, h) ?? { x: 0, y: 0, w, h };
          const size = 1024;
          const room = size * 0.76;
          const fit = Math.min(room / box.w, room / box.h);
          const [canvas, ctx] = canvasOf(size, size);
          ctx.drawImage(source, box.x, box.y, box.w, box.h, (size - box.w * fit) / 2, (size - box.h * fit) / 2, box.w * fit, box.h * fit);
          return canvas.toDataURL("image/png");
        });
        if (plan.icon !== "skip") say("Logo versions are set.");
      }
      say("Done. Check the sections below and change anything you like.");
      router.refresh();
    } catch (error) {
      say(error instanceof Error ? error.message : "Something went wrong.");
    }
    setBusy(false);
  };

  return (
    <section className="card space-y-3 border-accent">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Fill in the rest for me</h2>
        <button type="button" className="btn" onClick={run} disabled={busy} aria-busy={busy}>
          {busy ? "Working…" : missing > 0 ? `Fill in the ${missing} missing part${missing === 1 ? "" : "s"}` : "Check again"}
        </button>
      </div>
      <p className="hint">
        Writes your mission, audience, tone, words to avoid, hashtags, sign-off, imagery style, secondary colour and copyright
        line from your brand&apos;s own name, handle, pillars and colours, and makes the logo versions from your own logo.
        Nothing you have already written is changed, and you can edit everything afterwards.
      </p>
      {steps.length > 0 && (
        <ul className="space-y-0.5 text-sm" aria-live="polite">
          {steps.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
