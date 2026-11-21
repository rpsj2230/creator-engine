import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { DiscoveryAnswer, DiscoveryQuestion } from "@/lib/types";

export type StageSummary = {
  order: number;
  name: string;
  total: number;
  answered: number;
  skipped: number;
};

export async function loadDiscovery(brandId: string) {
  const supabase = await createClient();
  const [questions, answers] = await Promise.all([
    supabase
      .from("discovery_questions")
      .select("*")
      .eq("active", true)
      .or(`brand_id.is.null,brand_id.eq.${brandId}`)
      .order("stage_order")
      .order("sort_order"),
    supabase.from("discovery_answers").select("question_id, status, answer").eq("brand_id", brandId),
  ]);
  if (questions.error) throw new Error(questions.error.message);
  if (answers.error) throw new Error(answers.error.message);

  const allQuestions = (questions.data ?? []) as DiscoveryQuestion[];
  const answerMap = new Map(((answers.data ?? []) as DiscoveryAnswer[]).map((a) => [a.question_id, a]));

  const stages: StageSummary[] = [];
  for (const question of allQuestions) {
    let stage = stages.find((s) => s.order === question.stage_order);
    if (!stage) {
      stage = { order: question.stage_order, name: question.stage, total: 0, answered: 0, skipped: 0 };
      stages.push(stage);
    }
    stage.total += 1;
    const answer = answerMap.get(question.id);
    if (answer?.status === "answered") stage.answered += 1;
    if (answer?.status === "skipped") stage.skipped += 1;
  }
  return { questions: allQuestions, answerMap, stages };
}
