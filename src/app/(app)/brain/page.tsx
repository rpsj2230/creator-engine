import type { Metadata } from "next";
import { approveConstitution, generateConstitution, saveConstitutionDraft } from "@/app/actions";
import { BrainNav } from "@/components/brain-nav";
import { Flash, type FlashParams } from "@/components/flash";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { createClient } from "@/lib/supabase/server";
import { PROVENANCE_LABEL, type BrandDocument } from "@/lib/types";

export const metadata: Metadata = { title: "Brand Brain" };

function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString("en-SG", { dateStyle: "medium", timeStyle: "short" }) : "";
}

export default async function BrainPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  const brand = await getActiveBrand();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("brand_documents")
    .select("*")
    .eq("brand_id", brand.id)
    .eq("kind", "constitution")
    .order("version", { ascending: false });
  if (error) throw new Error(error.message);
  const documents = (data ?? []) as BrandDocument[];
  const approved = documents.find((d) => d.status === "approved");
  const pending = documents.find((d) => d.status === "draft" || d.status === "proposed");
  const superseded = documents.filter((d) => d.status === "superseded");
  const editable = canEdit(brand.role);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold">Brand Brain: {brand.name}</h1>
      <BrainNav current="/brain" />
      <Flash {...flash} />

      {pending && (
        <section className="card mb-6 border-warn">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Proposal: version {pending.version}</h2>
            <span className="badge">Awaiting your approval</span>
          </div>
          <p className="hint mb-4">
            Built only from your Brand Discovery answers. Edit any section, then approve. It is not used by any agent
            until approved.
          </p>
          <form action={saveConstitutionDraft} className="space-y-4">
            <input type="hidden" name="document_id" value={pending.id} />
            {pending.content.sections.map((section) => (
              <div key={section.key}>
                <label className="label" htmlFor={`section_${section.key}`}>
                  {section.title} <span className="badge ml-1">{PROVENANCE_LABEL[section.provenance]}</span>
                </label>
                <textarea
                  className="input font-mono"
                  id={`section_${section.key}`}
                  name={`section_${section.key}`}
                  rows={Math.min(14, Math.max(3, section.body.split("\n").length + 1))}
                  defaultValue={section.body}
                  readOnly={!editable}
                />
              </div>
            ))}
            {editable && <button className="btn-secondary">Save changes</button>}
          </form>
          {pending.content.open_items.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-medium">
                {pending.content.open_items.length} open items not yet answered
              </summary>
              <ul className="hint mt-2 list-disc pl-5">
                {pending.content.open_items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </details>
          )}
          {brand.role === "owner" && (
            <form action={approveConstitution} className="mt-5 border-t border-border pt-4">
              <input type="hidden" name="document_id" value={pending.id} />
              <label className="label" htmlFor="reason">Reason for this version (optional)</label>
              <input className="input mb-3" id="reason" name="reason" maxLength={300} />
              <button className="btn">Approve and activate version {pending.version}</button>
              <p className="hint mt-2">Save your edits first. Approval locks this version; later changes need a new version.</p>
            </form>
          )}
        </section>
      )}

      {approved ? (
        <section className="card mb-6">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Active Constitution: version {approved.version}</h2>
            <span className="badge">Approved {formatDate(approved.approved_at)}</span>
          </div>
          <div className="space-y-4">
            {approved.content.sections.map((section) => (
              <div key={section.key}>
                <h3 className="text-sm font-semibold">{section.title}</h3>
                <p className="whitespace-pre-wrap text-sm">{section.body}</p>
              </div>
            ))}
          </div>
        </section>
      ) : (
        !pending && (
          <section className="card mb-6">
            <h2 className="text-lg font-semibold">No Brand Constitution yet</h2>
            <p className="hint mt-1">Answer Brand Discovery questions, then generate a proposal to review.</p>
          </section>
        )
      )}

      {editable && (
        <form action={generateConstitution} className="mb-6">
          <button className="btn-secondary">
            {pending ? "Regenerate proposal from current answers" : approved ? "Propose a new version" : "Generate proposal"}
          </button>
          {pending && <p className="hint mt-2">Regenerating replaces the edits in the current proposal.</p>}
        </form>
      )}

      {superseded.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold">Previous versions</h2>
          <ul className="space-y-2">
            {superseded.map((doc) => (
              <li key={doc.id} className="card">
                <details>
                  <summary className="cursor-pointer text-sm font-medium">
                    Version {doc.version}, approved {formatDate(doc.approved_at)}
                  </summary>
                  <div className="mt-3 space-y-3">
                    {doc.content.sections.map((section) => (
                      <div key={section.key}>
                        <h3 className="text-sm font-semibold">{section.title}</h3>
                        <p className="whitespace-pre-wrap text-sm">{section.body}</p>
                      </div>
                    ))}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
