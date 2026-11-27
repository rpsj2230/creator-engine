import type { Metadata } from "next";
import { createBrand } from "@/app/actions";
import { Flash, type FlashParams } from "@/components/flash";
import { BRAND_TEMPLATES } from "@/lib/templates";

export const metadata: Metadata = { title: "New brand" };

export default async function NewBrandPage({ searchParams }: { searchParams: FlashParams }) {
  const flash = await searchParams;
  return (
    <div className="max-w-xl">
      <h1 className="text-2xl font-bold">Create a brand</h1>
      <p className="hint mb-6 mt-1">
        Each brand has its own Brand Brain, strategy and content. You can run several side by side.
      </p>
      <Flash {...flash} />
      <form action={createBrand} className="card space-y-4">
        <div>
          <label className="label" htmlFor="name">Brand name</label>
          <input className="input" id="name" name="name" required minLength={2} maxLength={80} placeholder="Your brand name" />
        </div>
        <div>
          <label className="label" htmlFor="description">Short description (optional)</label>
          <textarea className="input" id="description" name="description" rows={2} maxLength={500} />
        </div>
        <div>
          <label className="label" htmlFor="primary_language">Primary language</label>
          <select className="input" id="primary_language" name="primary_language" defaultValue="English">
            <option>English</option>
            <option>Hindi</option>
            <option>Hinglish</option>
          </select>
        </div>
        <fieldset>
          <legend className="label">Starting point</legend>
          <div className="space-y-2">
            {BRAND_TEMPLATES.map((template, index) => (
              <label key={template.id} className="flex cursor-pointer gap-3 rounded-lg border border-border p-3">
                <input type="radio" name="template" value={template.id} defaultChecked={index === 0} className="mt-1" />
                <span>
                  <span className="block text-sm font-semibold">{template.label}</span>
                  <span className="hint">{template.description}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="hint mt-2">A starting point only proposes content pillars. Nothing is final until you approve it.</p>
        </fieldset>
        <button className="btn">Create brand and start discovery</button>
      </form>
    </div>
  );
}
