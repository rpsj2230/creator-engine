import "server-only";

// Azure Speech neural text-to-speech. Short clips, so one request each.
export function azureConfigured(): boolean {
  return Boolean(process.env.AZURE_SPEECH_KEY && process.env.AZURE_SPEECH_REGION);
}

const MP3_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

export async function synthesize(ssml: string): Promise<ArrayBuffer> {
  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION;
  if (!key || !region) throw new Error("Voice is not set up: AZURE_SPEECH_KEY and AZURE_SPEECH_REGION are missing.");
  let res: Response;
  try {
    res = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        "Ocp-Apim-Subscription-Key": key,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": MP3_FORMAT,
        "User-Agent": "CreatorEngine",
      },
      body: ssml,
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
  } catch {
    throw new Error("Could not reach the voice service. Try again in a moment.");
  }
  if (res.status === 429) throw new Error("The free voice quota is used up for now. It resets monthly; try again later.");
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).slice(0, 200);
    throw new Error(`The voice service returned HTTP ${res.status}${body ? `: ${body}` : ""}`);
  }
  return res.arrayBuffer();
}
