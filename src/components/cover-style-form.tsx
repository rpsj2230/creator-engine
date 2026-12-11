"use client";

import { useState } from "react";
import { saveCoverStyle } from "@/app/presenter-actions";
import { fixStyle, styleSummary, type CoverStyleSpec } from "@/lib/media/cover-style-core";
import { LOOK_LABEL_MAX } from "@/lib/media/presenter-core";
import { partLabel, rawStyle, sameStyleAs, settledNotes, STYLE_PARTS, styleField, type RawStyle } from "@/lib/media/presenter-settings-core";
import { CoverStylePreview, type CoverColors } from "./cover-style-preview";

// Settings → Presenter → Add a style (or change one the owner added): one
// choice per part, and a sketch and a line saying what will be drawn once
// parts that do not go together are settled. The server settles them again.

type Style = { key: string; name: string; spec: CoverStyleSpec };

export function CoverStyleForm({ initial, others, colors, submitLabel }: { initial?: Style; others: Style[]; colors: CoverColors; submitLabel: string }) {
  const [raw, setRaw] = useState<RawStyle>(() => rawStyle(initial?.spec ?? fixStyle({})));
  const spec = fixStyle(raw);
  const notes = settledNotes(raw, spec);
  const same = sameStyleAs(others, spec, initial?.key);
  const summary = styleSummary(spec);

  return (
    <form action={saveCoverStyle} className="@container space-y-3">
      {initial && <input type="hidden" name="style_id" value={initial.key} />}
      <div className="flex gap-4">
        <div className="min-w-0 flex-1 space-y-3">
          <label className="block text-sm">
            <span className="label">Name</span>
            <input name="style_name" className="input" required maxLength={LOOK_LABEL_MAX} defaultValue={initial?.name ?? ""} placeholder="Navy poster" />
          </label>
          <div className="grid gap-3 @md:grid-cols-2">
            {STYLE_PARTS.map(({ part, title, options }) => (
              <label key={part} className="block text-sm">
                <span className="label">{title}</span>
                <select name={styleField(part)} className="input" value={raw[part] ?? spec[part]} onChange={(e) => setRaw({ ...raw, [part]: e.target.value })}>
                  {(options as readonly string[]).map((o) => (
                    <option key={o} value={o}>{partLabel(part, o)}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name={styleField("behind")} className="mt-1" checked={Boolean(raw.behind)} onChange={(e) => setRaw({ ...raw, behind: e.target.checked })} />
            <span>
              Words large behind me <span className="hint">(with Cut out, In the middle and the words Above)</span>
            </span>
          </label>
        </div>
        <figure className="m-0 flex shrink-0 flex-col items-center gap-1 pt-7">
          <CoverStylePreview spec={spec} colors={colors} label={`Sketch of the cover: ${summary}`} />
          <figcaption className="hint text-center text-xs">Sketch</figcaption>
        </figure>
      </div>
      <p className="text-sm" aria-live="polite">
        <span className="font-medium">Drawn as:</span> {summary}.
      </p>
      {notes.length > 0 && (
        <div className="hint">
          <p>Settled so the parts go together:</p>
          <ul className="list-disc pl-5">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
      {same && <p className="hint">This draws the same as “{same}”.</p>}
      <button className="btn">{submitLabel}</button>
    </form>
  );
}
