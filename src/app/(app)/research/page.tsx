import { redirect } from "next/navigation";

// Research now lives under Brand Brain.
export default function LegacyResearchPage() {
  redirect("/brain/research");
}
