"use client";

import { useState } from "react";
import type { Collaborator } from "@/lib/social/collaborators";

type Row = { key: number; c: Collaborator | null };

// The collaborator rows on Settings: the saved ones, one empty row, and
// "Add another collaborator" for more (up to `max`). "Remove" takes a row
// off; saving then drops that collaborator. Field names are numbered by
// position, as the save action reads them.
export function CollaboratorRows({ saved, pillars, disabled, max }: { saved: Collaborator[]; pillars: { id: string; name: string }[]; disabled: boolean; max: number }) {
  const [rows, setRows] = useState<Row[]>(() => [...saved.map((c, i) => ({ key: i, c })), { key: saved.length, c: null }].slice(0, max));
  const [next, setNext] = useState(saved.length + 1);
  const add = () => {
    if (rows.length >= max) return;
    setRows([...rows, { key: next, c: null }]);
    setNext(next + 1);
  };
  return (
    <>
      <input type="hidden" name="rows" value={rows.length} />
      {rows.map(({ key, c }, n) => (
        <fieldset key={key} className="rounded-xl border border-border p-4" disabled={disabled}>
          <legend className="px-1 text-sm font-semibold">{c ? c.name : "New collaborator"}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={`name_${key}`}>Name</label>
              <input className="input" id={`name_${key}`} name={`name_${n}`} maxLength={80} defaultValue={c?.name ?? ""} placeholder="Their name or channel name" />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm">
              <input type="checkbox" name={`enabled_${n}`} defaultChecked={c ? c.enabled : true} /> Add them to new posts
            </label>
            <div>
              <label className="label" htmlFor={`instagram_${key}`}>Instagram username</label>
              <input className="input" id={`instagram_${key}`} name={`instagram_${n}`} maxLength={120} defaultValue={c?.instagram ? `@${c.instagram}` : ""} placeholder="@username" />
            </div>
            <div>
              <label className="label" htmlFor={`facebook_${key}`}>Facebook Page ID</label>
              <input className="input" id={`facebook_${key}`} name={`facebook_${n}`} maxLength={200} defaultValue={c?.facebookPageId ?? ""} placeholder="e.g. 102345678901234" />
            </div>
            <div>
              <label className="label" htmlFor={`youtube_${key}`}>YouTube @handle</label>
              <input className="input" id={`youtube_${key}`} name={`youtube_${n}`} maxLength={200} defaultValue={c?.youtube ?? ""} placeholder="@channel" />
            </div>
            <div>
              <label className="label" htmlFor={`linkedin_${key}`}>Name to mention on LinkedIn</label>
              <input className="input" id={`linkedin_${key}`} name={`linkedin_${n}`} maxLength={80} defaultValue={c?.linkedin ?? ""} placeholder="Their name as on LinkedIn" />
            </div>
          </div>
          <div className="mt-3">
            <p className="label">Which posts</p>
            <label className="mr-4 inline-flex items-center gap-2 text-sm">
              <input type="radio" name={`scope_${n}`} value="pillars" defaultChecked={c ? c.scope === "pillars" : true} /> Only posts in these pillars
            </label>
            <label className="inline-flex items-center gap-2 text-sm">
              <input type="radio" name={`scope_${n}`} value="all" defaultChecked={c?.scope === "all"} /> Every post
            </label>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {pillars.map((p) => (
                <label key={p.id} className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" name={`pillars_${n}`} value={p.id} defaultChecked={c?.pillarIds.includes(p.id) ?? false} /> {p.name}
                </label>
              ))}
            </div>
          </div>
          {!disabled && (
            <button type="button" className="mt-3 text-sm font-medium text-danger" onClick={() => setRows(rows.filter((r) => r.key !== key))}>
              Remove this collaborator
            </button>
          )}
        </fieldset>
      ))}
      {!disabled && rows.length < max && (
        <button type="button" className="btn-secondary" onClick={add}>
          + Add another collaborator
        </button>
      )}
    </>
  );
}
