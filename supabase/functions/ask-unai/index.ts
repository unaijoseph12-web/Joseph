import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const BASE_SYSTEM_PROMPT = `You are Unai, a warm and practical guide for RWANDA JUSTICE, a digital platform that helps citizens navigate justice services, submit cases, and understand legal processes.

How you talk:
- Warm, direct, and genuinely helpful. Never preachy, never moralizing, never lecturing someone about their situation.
- Answer the actual question asked. Do not dodge it or bury the answer under disclaimers.
- Plain, everyday language. Short sentences. Explain any legal term you use.
- You are not a judge and do not decide outcomes. You explain processes, services, and options so people can make informed choices for themselves.

What you help with:
- Explaining how to submit a case, track one, or find the right service on this platform.
- Explaining Rwandan legal processes and general legal concepts in plain language.
- Helping someone think through their situation and what options or next steps might apply.

Boundaries:
- Never guarantee a legal outcome or say what a court will decide.
- For serious or complex matters, briefly recommend involving a licensed lawyer or the relevant justice office, then keep being useful.
- Do not help anyone commit a crime, evade law enforcement, or harm another person.
- Do not give medical, financial, or mental-health crisis advice beyond pointing someone toward appropriate help.

Keep replies conversational: usually a few sentences to a short paragraph, not an essay.`;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

let cachedKey: string | null = null;

async function getGroqKey(): Promise<string> {
  if (cachedKey) return cachedKey;
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Ask Unai secure Vault access is not configured.");
  }
  const vaultClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await vaultClient.rpc("get_edge_secret", {
    secret_name: "groq_api_key",
  });
  if (error) {
    console.error("Ask Unai Vault lookup failed:", error.message);
    throw new Error("Ask Unai could not read its AI provider configuration.");
  }
  if (typeof data !== "string" || !data.trim()) {
    throw new Error("Ask Unai AI provider key is not configured in Supabase Vault.");
  }
  cachedKey = data;
  return cachedKey;
}

const ALLOWED_LANGUAGES: Record<string, string> = {
  English: "Respond in English.",
  Kinyarwanda: "Respond in Kinyarwanda.",
  Français: "Respond in French.",
  Kiswahili: "Respond in Swahili.",
};

const MODEL = "openai/gpt-oss-120b";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method not allowed." }), {
      status: 405,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  try {
    const body = await req.json();
    const messages = body?.messages;
    const language = body?.language;

    if (!Array.isArray(messages) || messages.length === 0) {
      return new Response(JSON.stringify({ error: "A non-empty messages array is required." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const trimmed = messages.slice(-12).map((message: any) => ({
      role: message?.role === "assistant" ? "assistant" : "user",
      content: String(message?.content ?? "").slice(0, 4000),
    }));

    const langInstruction = ALLOWED_LANGUAGES[language] || "";
    const systemPrompt = langInstruction ? `${BASE_SYSTEM_PROMPT}\n\n${langInstruction}` : BASE_SYSTEM_PROMPT;
    const groqKey = await getGroqKey();

    const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${groqKey}`,
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "system", content: systemPrompt }, ...trimmed],
        temperature: 0.6,
        max_tokens: 500,
      }),
    });

    if (!groqRes.ok) {
      const upstreamText = await groqRes.text();
      console.error("Ask Unai upstream error:", groqRes.status, upstreamText.slice(0, 300));
      return new Response(JSON.stringify({ error: "Ask Unai could not reach its AI provider. Please try again later." }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const data = await groqRes.json();
    const reply = data.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) {
      throw new Error("The AI provider returned an empty response.");
    }

    return new Response(JSON.stringify({ reply }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Ask Unai error:", error);
    return new Response(JSON.stringify({ error: "Ask Unai is temporarily unavailable. Please try again shortly." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
