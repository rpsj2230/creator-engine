import type { Metadata } from "next";
import Link from "@/components/app-link";
import { notFound } from "next/navigation";
import { DetailNav } from "@/components/detail-nav";
import { saveDiscoveryStage } from "@/app/actions";
import { canEdit, getActiveBrand } from "@/lib/brand";
import { loadDiscovery } from "@/lib/discovery";
import { Flash, type FlashParams } from "@/components/flash";

export const metadata: Metadata = { title: "Brand Discovery" };

export default async function StagePage({
  params,
  searchParams,
}: {
  params: Promise<{ stage: string }>;
  searchParams: FlashParams;
}) {
  const { stage: stageParam } = await params;
  const flash = await searchParams;
  const stageOrder = Number(stageParam);
  const brand = await getActiveBrand();
  const { questions, answerMap, stages } = await loadDiscovery(brand.id);
  const stage = stages.find((s) => s.order === stageOrder);
  if (!stage) notFound();
  const stageQuestions = questions.filter((q) => q.stage_order === stageOrder);
  const editable = canEdit(brand.role);

  return (
    <div className="max-w-2xl">
      <Link href="/discovery" className="hint">← All stages</Link>
      <div className="mt-2">
        <DetailNav current={`/discovery/${stage.order}`} items={stages.map((st) => ({ href: `/discovery/${st.order}`, title: st.name }))} name="Discovery stages" />
      </div>
      <h1 className="mt-2 text-2xl font-bold">{stage.order}. {stage.name}</h1>
      <p className="hint mb-6 mt-1">Stage {stages.indexOf(stage) + 1} of {stages.length}. Leave blank anything you are unsure about.</p>
      <Flash {...flash} />
      <form action={saveDiscoveryStage} className="space-y-4">
        <input type="hidden" name="stage_order" value={stageOrder} />
        {stageQuestions.map((question) => {
          const answer = answerMap.get(question.id);
          const value = answer?.status === "answered" ? answer.answer : null;
          const field = `q_${question.id}`;
          return (
            <fieldset key={question.id} className="card" disabled={!editable}>
              <legend className="sr-only">{question.prompt}</legend>
              <label className="label" htmlFor={question.answer_type.endsWith("choice") ? undefined : field}>
                {question.prompt}
                {answer?.status === "skipped" && <span className="badge ml-2">Skipped</span>}
              </label>
              {question.help_text && <p className="hint mb-2">{question.help_text}</p>}
              {question.answer_type === "long_text" && (
                <textarea className="input" id={field} name={field} rows={4} defaultValue={typeof value === "string" ? value : ""} />
              )}
              {question.answer_type === "text" && (
                <input className="input" id={field} name={field} defaultValue={typeof value === "string" ? value : ""} />
              )}
              {question.answer_type === "single_choice" && (
                <div className="space-y-1">
                  {(question.options ?? []).map((option) => (
                    <label key={option} className="flex items-center gap-2 text-sm">
                      <input type="radio" name={field} value={option} defaultChecked={value === option} />
                      {option}
                    </label>
                  ))}
                </div>
              )}
              {question.answer_type === "multi_choice" && (
                <div className="grid gap-1 sm:grid-cols-2">
                  {(question.options ?? []).map((option) => (
                    <label key={option} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name={field}
                        value={option}
                        defaultChecked={Array.isArray(value) && value.includes(option)}
                      />
                      {option}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          );
        })}
        {editable ? (
          <div className="flex flex-wrap gap-2">
            <button className="btn" name="intent" value="save">Save and continue</button>
            <button className="btn-secondary" name="intent" value="skip">Skip unanswered for now</button>
          </div>
        ) : (
          <p className="hint">You have view-only access to this brand.</p>
        )}
      </form>
    </div>
  );
}
