import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// ADVISORY PHOTO CHECK
// Gives a signed-in citizen a non-binding hint about whether their selfie and
// the photo on their ID look consistent. This is NOT identity verification and
// must never be used as a security control. Nothing is stored: images are
// forwarded to Gemini once and discarded; only a short text result is returned.
//
// If this ever 404s, check https://ai.google.dev/gemini-api/docs/models and
// swap the model id below.
const MODEL = "gemini-2.5-flash";
const MAX_B64_LENGTH = 3_000_000; // ~2.2 MB of image data per photo (client resizes first)
const ALLOWED_MIME = ["image/jpeg", "image/png", "image/webp"];
const ASSESSMENTS = ["likely_same", "unsure", "likely_different", "cannot_assess"];
const CLARITY = ["clear", "unclear", "not_visible"];

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const SYSTEM_PROMPT = `You help a citizen double-check two photos before they attach them to a justice-service request.
Image 1 is a selfie. Image 2 is a photo of their national ID card.

Rules:
- This is a non-binding hint for the person themselves. It is NOT identity verification. Never say or imply that anyone is "verified" or "confirmed".
- Never name or guess who anyone is. Never read out ID numbers, names, addresses or any other personal details printed on the card.
- Judge only visible, general consistency (face present, photo quality, whether the face in the selfie plausibly resembles the face on the card).
- If either photo is blurry, cropped, dark, or the card photo is not visible, say so and use "unsure" or "cannot_assess".
- Be modest and kind. When in doubt, choose "unsure".
- "note" is one or two short, plain sentences addressed to the person (e.g. how to retake a better photo).`;

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    faceInSelfie: { type: "BOOLEAN" },
    faceInIdPhoto: { type: "BOOLEAN" },
    selfieClarity: { type: "STRING", enum: CLARITY },
    idPhotoClarity: { type: "STRING", enum: CLARITY },
    assessment: { type: "STRING", enum: ASSESSMENTS },
    note: { type: "STRING" },
  },
  required: ["faceInSelfie", "faceInIdPhoto", "selfieClarity", "idPhotoClarity", "assessment", "note"],
};

// ---- Secrets (Vault) -------------------------------------------------------
const secretCache = new Map<string, string>();
async function getSecret(name: string): Promise<string> {
  const hit = secretCache.get(name);
  if (hit) return hit;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) throw new Error("Secure Vault access is not configured.");
  const vaultClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await vaultClient.rpc("get_edge_secret", { secret_name: name });
  if (error) {
    console.error("Photo-check Vault lookup failed:", error.message);
    throw new Error("Photo-check AI provider configuration could not be read.");
  }
  if (typeof data !== "string" || !data.trim()) throw new Error(`secret ${name} not found`);
  secretCache.set(name, data);
  return data;
}

// ---- Best-effort throttle: protects the free quota (per warm instance) -----
const recent = new Map<string, number[]>();
function throttled(userId: string): boolean {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  const hits = (recent.get(userId) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= 5) { recent.set(userId, hits); return true; }
  hits.push(now);
  recent.set(userId, hits);
  return false;
}

function validImage(img: any): boolean {
  return img && typeof img.data === "string" && img.data.length > 100 && img.data.length <= MAX_B64_LENGTH &&
    ALLOWED_MIME.includes(img.mimeType) && /^[A-Za-z0-9+/=]+$/.test(img.data);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    // 1) Must be a signed-in user (works regardless of API key format).
    const authHeader = req.headers.get("Authorization") ?? "";
    const supa = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: authError } = await supa.auth.getUser();
    if (authError || !userData?.user) return json({ error: "Please sign in to use the photo check." }, 401);

    if (throttled(userData.user.id)) {
      return json({ error: "You've run this check a few times already. Please wait a few minutes and try again." }, 429);
    }

    // 2) Explicit consent + valid images.
    const body = await req.json();
    if (body?.consent !== true) return json({ error: "Consent is required to run the photo check." }, 400);
    if (!validImage(body?.selfie) || !validImage(body?.idPhoto)) {
      return json({ error: "Both photos must be JPEG, PNG or WebP images under about 2 MB." }, 400);
    }

    // 3) Ask Gemini. Images are never logged or stored.
    const apiKey = await getSecret("gemini_api_key");
    const gemRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{
          role: "user",
          parts: [
            { text: "Image 1 (selfie):" },
            { inline_data: { mime_type: body.selfie.mimeType, data: body.selfie.data } },
            { text: "Image 2 (photo of ID card):" },
            { inline_data: { mime_type: body.idPhoto.mimeType, data: body.idPhoto.data } },
            { text: "Return the JSON result." },
          ],
        }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 500,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });

    if (!gemRes.ok) {
      console.error("gemini status", gemRes.status);
      return json({ error: `The AI service couldn't check these photos right now (code ${gemRes.status}). You can continue without it.` }, 502);
    }

    const gem = await gemRes.json();
    const text = gem?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      // Blocked or declined: degrade gracefully instead of failing.
      return json({
        faceInSelfie: false, faceInIdPhoto: false, selfieClarity: "unclear", idPhotoClarity: "unclear",
        assessment: "cannot_assess",
        note: "The AI service declined to compare these photos. You can continue without this check.",
      });
    }

    let parsed: any;
    try { parsed = JSON.parse(text); } catch { parsed = {}; }

    return json({
      faceInSelfie: parsed.faceInSelfie === true,
      faceInIdPhoto: parsed.faceInIdPhoto === true,
      selfieClarity: CLARITY.includes(parsed.selfieClarity) ? parsed.selfieClarity : "unclear",
      idPhotoClarity: CLARITY.includes(parsed.idPhotoClarity) ? parsed.idPhotoClarity : "unclear",
      assessment: ASSESSMENTS.includes(parsed.assessment) ? parsed.assessment : "cannot_assess",
      note: String(parsed.note ?? "").slice(0, 300),
    });
  } catch (err) {
    console.error("photo-check error", String(err).slice(0, 200));
    return json({ error: "Something went wrong running the photo check. You can continue without it." }, 500);
  }
});
