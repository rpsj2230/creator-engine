"use client";

import { useState } from "react";
import { wordSwapLines, type BrandIdentity } from "@/lib/brand-kit/identity";

type ImageOption = { id: string; title: string };

// The wider brand identity, as fields inside the Brand Kit form. Each group
// says what the system does with it, so nothing here is decoration.
export function BrandIdentityFields({ identity, images, ready }: { identity: BrandIdentity; images: ImageOption[]; ready: boolean }) {
  const [secondaryOn, setSecondaryOn] = useState(Boolean(identity.secondaryColor));
  const [neutralOn, setNeutralOn] = useState(Boolean(identity.neutralColor));
  const [secondary, setSecondary] = useState(identity.secondaryColor ?? "#0b1e3a");
  const [neutral, setNeutral] = useState(identity.neutralColor ?? "#94a3b8");

  return (
    <>
      {!ready && (
        <p role="status" className="card border-warn text-sm">
          To save the sections below (logo variants to legal lines), run migration <code>0028_brand_identity.sql</code> in
          Supabase. Everything above saves as usual.
        </p>
      )}

      <section className="card space-y-4">
        <h2 className="font-semibold">Logo variants</h2>
        <p className="hint">
          Used on slide images: a dark slide gets the logo made for dark backgrounds, a light slide the one for light
          backgrounds. Leave any as None to use your main watermark or logo.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Pick label="For dark backgrounds (a light logo)" name="id_logo_dark" value={identity.logoOnDarkAssetId} images={images} />
          <Pick label="For light backgrounds (a dark logo)" name="id_logo_light" value={identity.logoOnLightAssetId} images={images} />
          <Pick label="Icon only (no name)" name="id_icon" value={identity.iconAssetId} images={images} />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-semibold">Extended palette</h2>
        <p className="hint">The secondary colour becomes the soft wash behind your slide images. The neutral is kept for reference on the brand sheet.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="id_secondary_on" checked={secondaryOn} onChange={(e) => setSecondaryOn(e.target.checked)} /> Secondary colour
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input type="color" value={secondary} onChange={(e) => setSecondary(e.target.value)} disabled={!secondaryOn} className="h-9 w-10 rounded border border-border" aria-label="Secondary colour" />
              <input className="input font-mono text-xs" name="id_secondary" value={secondary} onChange={(e) => setSecondary(e.target.value)} disabled={!secondaryOn} />
            </div>
          </div>
          <div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="id_neutral_on" checked={neutralOn} onChange={(e) => setNeutralOn(e.target.checked)} /> Neutral colour
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input type="color" value={neutral} onChange={(e) => setNeutral(e.target.value)} disabled={!neutralOn} className="h-9 w-10 rounded border border-border" aria-label="Neutral colour" />
              <input className="input font-mono text-xs" name="id_neutral" value={neutral} onChange={(e) => setNeutral(e.target.value)} disabled={!neutralOn} />
            </div>
          </div>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Voice and messaging</h2>
        <p className="hint">
          Given to the writer on every post. Words to avoid are also enforced: a draft that uses them is flagged by the
          automatic quality check and sent back.
        </p>
        <Area label="What the brand is for (one or two sentences)" name="id_mission" value={identity.mission} placeholder="Helping Indians abroad use AI and automation to save time, with honest notes on life in Singapore." />
        <Area label="Who it speaks to" name="id_audience" value={identity.audience} placeholder="Working professionals in India and NRIs, 25 to 45, curious about AI but short on time." />
        <Line label="Tone, in a few words" name="id_tone" value={identity.toneWords.join(", ")} placeholder="clear, warm, practical, honest" />
        <Line label="Words and phrases you like to use" name="id_prefer" value={identity.preferredWords.join(", ")} placeholder="step by step, in plain words, here is how" />
        <Line label="Words to avoid" name="id_avoid" value={identity.avoidWords.join(", ")} placeholder="hack, guru, secret, guaranteed" />
        <div>
          <label className="label" htmlFor="id_swaps">Always say it this way (one per line: old → new)</label>
          <textarea className="input" id="id_swaps" name="id_swaps" rows={3} maxLength={2000} defaultValue={wordSwapLines(identity.wordSwaps)} placeholder={"AI chatbot / chatbot → AI agent"} />
          <p className="hint mt-1">Every AI agent follows these: topic planning, writing, reviews and captions. The old words are also treated as words to avoid.</p>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">On every post</h2>
        <p className="hint">Added automatically when a post is published or downloaded as a kit. A hashtag or line already in the post is not repeated.</p>
        <Line label="Brand hashtags (up to 8)" name="id_hashtags" value={identity.brandHashtags.map((h) => `#${h}`).join(" ")} placeholder="#TheNRITechie #NRILife" />
        <Line label="Caption sign-off" name="id_signoff" value={identity.signOff} placeholder="Follow @thenritechie for one practical idea a day." />
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Imagery style</h2>
        <p className="hint">Added to every AI-generated image, so pictures made for your videos share one look.</p>
        <Area label="How your visuals should look" name="id_image_style" value={identity.imageStyle} placeholder="Clean and modern, deep navy and cyan tones, soft natural light, real-looking people, no cartoon style." />
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Visual rules (strict, permanent)</h2>
        <p className="hint">
          Followed for every video, picture, thumbnail and slide. Your rules go to every agent that plans visuals; each stock clip and photo is checked against the blocked words (its tags, title and page address) before it is used, and a search or AI picture that touches one is replaced by a neutral scene. When nothing allowed is found, an explainer board or plain background is used instead. Watch each video before scheduling it: stock libraries do not describe every clip fully.
        </p>
        <div>
          <label className="label" htmlFor="id_visual_rules">Your rules, in your words</label>
          <textarea className="input min-h-32" id="id_visual_rules" name="id_visual_rules" defaultValue={identity.visualRules} maxLength={2000} placeholder="Never use, generate, select or display … Use neutral, professional visuals instead: modern workplaces, technology, everyday lifestyle and city scenes." />
        </div>
        <div>
          <label className="label" htmlFor="id_blocked_visuals">Blocked words (one per line or comma-separated)</label>
          <textarea className="input min-h-24" id="id_blocked_visuals" name="id_blocked_visuals" defaultValue={identity.blockedVisuals.join(", ")} maxLength={3000} placeholder="Words that, in a clip's or photo's description, mean it is never used" />
          <p className="hint mt-1">A word also blocks its plural. {identity.blockedVisuals.length} word{identity.blockedVisuals.length === 1 ? "" : "s"} saved.</p>
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Profiles</h2>
        <p className="hint">Your handles and links, kept in one place and shown on the brand sheet.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Line label="YouTube" name="id_p_youtube" value={identity.profiles.youtube} placeholder="@thenritechie" />
          <Line label="Instagram" name="id_p_instagram" value={identity.profiles.instagram} placeholder="@thenritechie" />
          <Line label="Facebook Page" name="id_p_facebook" value={identity.profiles.facebook} placeholder="facebook.com/thenritechie" />
          <Line label="LinkedIn" name="id_p_linkedin" value={identity.profiles.linkedin} placeholder="linkedin.com/in/…" />
          <Line label="X" name="id_p_x" value={identity.profiles.x} placeholder="@thenritechie" />
          <Line label="WhatsApp channel" name="id_p_whatsapp" value={identity.profiles.whatsapp} placeholder="whatsapp.com/channel/…" />
          <Line label="Website" name="id_p_website" value={identity.profiles.website} placeholder="https://…" />
        </div>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Legal</h2>
        <Line label="Copyright line" name="id_copyright" value={identity.copyrightLine} placeholder="© 2026 The NRI Techie. All rights reserved." />
        <Area label="Standard disclaimer (optional)" name="id_disclaimer" value={identity.disclaimer} placeholder="Views are my own. Not financial or immigration advice." />
      </section>
    </>
  );
}

function Pick({ label, name, value, images }: { label: string; name: string; value: string | null; images: ImageOption[] }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <select className="input" id={name} name={name} defaultValue={value ?? ""}>
        <option value="">None</option>
        {images.map((img) => (
          <option key={img.id} value={img.id}>{img.title}</option>
        ))}
      </select>
    </div>
  );
}

function Line({ label, name, value, placeholder }: { label: string; name: string; value: string; placeholder?: string }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input className="input" id={name} name={name} defaultValue={value} placeholder={placeholder} maxLength={400} />
    </div>
  );
}

function Area({ label, name, value, placeholder }: { label: string; name: string; value: string; placeholder?: string }) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <textarea className="input min-h-16" id={name} name={name} defaultValue={value} placeholder={placeholder} maxLength={600} />
    </div>
  );
}
