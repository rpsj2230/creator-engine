"use client";

import { useState } from "react";
import { saveBrandKit } from "@/app/brand-kit-actions";
import { BRAND_FONTS, type BrandKit } from "@/lib/brand-kit/kit";
import { watermarkCssPercent } from "@/lib/brand-kit/overlay";

type ImageOption = { id: string; title: string };

// Editor with a live 9:16 preview, so the owner can see the colours and
// watermark placement before saving.
export function BrandKitEditor({ kit, images, audio, canEdit }: { kit: BrandKit; images: ImageOption[]; audio: ImageOption[]; canEdit: boolean }) {
  const [v, setV] = useState(kit);
  const set = <K extends keyof BrandKit>(key: K, value: BrandKit[K]) => setV((p) => ({ ...p, [key]: value }));

  const wmId = v.watermark_asset_id ?? v.logo_asset_id;
  const css = watermarkCssPercent(1, { position: v.watermark_position, scale: v.watermark_scale, margin: v.watermark_margin });

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <form action={saveBrandKit} className="space-y-6">
        <fieldset disabled={!canEdit} className="space-y-6">
          <section className="card space-y-4">
            <h2 className="font-semibold">Logo and cover</h2>
            <p className="hint">Pick from your media library. Upload them there first if they are not listed.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Display logo" name="logo_asset_id" value={v.logo_asset_id} onChange={(x) => set("logo_asset_id", x)} images={images} />
              <Select label="Watermark (transparent)" name="watermark_asset_id" value={v.watermark_asset_id} onChange={(x) => set("watermark_asset_id", x)} images={images} />
              <Select label="Cover / banner" name="cover_asset_id" value={v.cover_asset_id} onChange={(x) => set("cover_asset_id", x)} images={images} />
              <Select label="Profile avatar (square)" name="avatar_asset_id" value={v.avatar_asset_id} onChange={(x) => set("avatar_asset_id", x)} images={images} />
            </div>
          </section>

          <section className="card space-y-4">
            <h2 className="font-semibold">Background music</h2>
            <p className="hint">Optional. A royalty-free track from your media library, mixed quietly under the narration on every video. Leave as None for voice only.</p>
            <Select label="Music track" name="music_asset_id" value={v.music_asset_id} onChange={(x) => set("music_asset_id", x)} images={audio} />
          </section>

          <section className="card space-y-4">
            <h2 className="font-semibold">Colours</h2>
            <div className="grid gap-3 sm:grid-cols-4">
              <Color label="Accent" name="accent_color" value={v.accent_color} onChange={(x) => { set("accent_color", x); set("primary_color", x); }} />
              <input type="hidden" name="primary_color" value={v.primary_color} />
              <Color label="Background" name="background_color" value={v.background_color} onChange={(x) => set("background_color", x)} />
              <Color label="Text" name="text_color" value={v.text_color} onChange={(x) => set("text_color", x)} />
            </div>
          </section>

          <section className="card space-y-4">
            <h2 className="font-semibold">Fonts</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <Font label="Headings" name="heading_font" value={v.heading_font} onChange={(x) => set("heading_font", x)} />
              <Font label="Body" name="body_font" value={v.body_font} onChange={(x) => set("body_font", x)} />
            </div>
          </section>

          <section className="card space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Watermark</h2>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="watermark_enabled" defaultChecked={v.watermark_enabled} onChange={(e) => set("watermark_enabled", e.target.checked)} /> Show on media
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="wm_pos">Position</label>
                <select id="wm_pos" name="watermark_position" className="input" value={v.watermark_position} onChange={(e) => set("watermark_position", e.target.value as BrandKit["watermark_position"])}>
                  <option value="bottom_right">Bottom right</option>
                  <option value="bottom_left">Bottom left</option>
                  <option value="top_right">Top right</option>
                  <option value="top_left">Top left</option>
                </select>
              </div>
              <Range label={`Size (${Math.round(v.watermark_scale * 100)}% of width)`} name="watermark_scale" min={0.04} max={0.3} step={0.005} value={v.watermark_scale} onChange={(x) => set("watermark_scale", x)} />
              <Range label={`Opacity (${Math.round(v.watermark_opacity * 100)}%)`} name="watermark_opacity" min={0.1} max={1} step={0.05} value={v.watermark_opacity} onChange={(x) => set("watermark_opacity", x)} />
              <Range label={`Edge margin (${Math.round(v.watermark_margin * 100)}%)`} name="watermark_margin" min={0} max={0.12} step={0.005} value={v.watermark_margin} onChange={(x) => set("watermark_margin", x)} />
            </div>
          </section>

          <section className="card space-y-3">
            <h2 className="font-semibold">Text</h2>
            <div>
              <label className="label" htmlFor="tagline">Tagline</label>
              <input className="input" id="tagline" name="tagline" maxLength={200} defaultValue={v.tagline ?? ""} />
            </div>
            <div>
              <label className="label" htmlFor="handle">Handle (optional)</label>
              <input className="input" id="handle" name="handle" maxLength={60} defaultValue={v.handle ?? ""} placeholder="@thenritechie" />
            </div>
          </section>

          {canEdit && <button className="btn">Save Brand Kit</button>}
        </fieldset>
      </form>

      <aside>
        <h2 className="mb-2 text-sm font-semibold text-muted">Live preview (9:16)</h2>
        <div
          className="relative mx-auto aspect-[9/16] w-full max-w-56 overflow-hidden rounded-xl border border-border"
          style={{ backgroundColor: v.background_color, color: v.text_color, fontFamily: `${v.heading_font}, system-ui, sans-serif` }}
        >
          <div className="flex h-full flex-col justify-center gap-2 p-4">
            <div className="h-1 w-8 rounded" style={{ backgroundColor: v.accent_color }} />
            <p className="text-lg font-extrabold leading-tight">Your hook headline goes here</p>
            <p className="text-xs opacity-80">{v.tagline ?? "Bridging Innovation Across Borders"}</p>
          </div>
          {v.watermark_enabled && wmId && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/media/${wmId}`}
              alt="watermark"
              className="absolute"
              style={{
                width: `${css.widthPct}%`,
                opacity: v.watermark_opacity,
                [css.side]: `${css.insetX}%`,
                [css.vertical]: `${css.insetY}%`,
              }}
            />
          )}
        </div>
        <p className="hint mt-2">The watermark shows in the chosen corner. The preview updates as you change settings.</p>

        <h3 className="mb-2 mt-4 text-sm font-semibold text-muted">Your selected assets</h3>
        <ul className="grid grid-cols-2 gap-2">
          {([
            ["Logo", v.logo_asset_id],
            ["Watermark", v.watermark_asset_id],
            ["Cover", v.cover_asset_id],
            ["Avatar", v.avatar_asset_id],
          ] as [string, string | null][]).map(([label, assetId]) => (
            <li key={label} className="rounded-lg border border-border p-1.5 text-center">
              <div className="flex aspect-square items-center justify-center overflow-hidden rounded bg-surface-2">
                {assetId ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/media/${assetId}`} alt={label} className="h-full w-full object-contain" />
                ) : (
                  <span className="text-[10px] text-muted">not set</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-muted">{label}</p>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

function Select({ label, name, value, onChange, images }: { label: string; name: string; value: string | null; onChange: (v: string | null) => void; images: ImageOption[] }) {
  return (
    <div>
      <label className="label">{label}</label>
      <select className="input" name={name} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">None</option>
        {images.map((img) => (
          <option key={img.id} value={img.id}>{img.title}</option>
        ))}
      </select>
    </div>
  );
}

function Color({ label, name, value, onChange }: { label: string; name: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <div className="flex items-center gap-2">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-10 rounded border border-border" aria-label={label} />
        <input className="input font-mono text-xs" name={name} value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}

function Font({ label, name, value, onChange }: { label: string; name: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <select className="input" name={name} value={value} onChange={(e) => onChange(e.target.value)} style={{ fontFamily: `${value}, sans-serif` }}>
        {BRAND_FONTS.map((f) => (
          <option key={f} value={f}>{f}</option>
        ))}
      </select>
    </div>
  );
}

function Range({ label, name, min, max, step, value, onChange }: { label: string; name: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <label className="label">{label}</label>
      <input type="range" name={name} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
    </div>
  );
}
