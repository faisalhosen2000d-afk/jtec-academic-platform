import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { downloadMaterialBuffer } from "@/lib/material-storage";
import { callGemini, type GeminiPart } from "@/lib/gemini";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ success: false, error: "Authentication is required." }, { status: 401 });
    }

    const rl = await checkRateLimit({ key: `ai-highlights:${user.id}`, limit: 10, windowSeconds: 60 });
    if (!rl.allowed) {
      return rateLimitExceededResponse(rl.retryAfterSeconds);
    }

    const body = (await request.json()) as {
      noticeId?: string;
      mode?: "en" | "bn" | "ask";
      question?: string;
    };

    const noticeId = String(body.noticeId || "").trim();
    const mode = body.mode || "en";
    if (!noticeId) {
      return NextResponse.json({ success: false, error: "Notice ID is required." }, { status: 400 });
    }

    const { data: notice, error: noticeError } = await supabase
      .from("notices")
      .select("id, title, content, created_at")
      .eq("id", noticeId)
      .eq("is_archived", false)
      .maybeSingle();

    if (noticeError || !notice) {
      return NextResponse.json({ success: false, error: "Notice not found." }, { status: 404 });
    }

    const serviceSupabase = createServiceRoleClient();
    const { data: attachments } = await serviceSupabase
      .from("notice_attachments")
      .select("file_path, file_type, file_size_bytes")
      .eq("notice_id", noticeId);

    const parts: GeminiPart[] = [];
    let attachedCount = 0;

    if (attachments && attachments.length > 0) {
      for (const att of attachments.slice(0, 2)) {
        const ft = (att.file_type || "").toLowerCase();
        const isSupported = ft.includes("pdf") || ft.startsWith("image/");
        if (!isSupported || att.file_size_bytes > 4 * 1024 * 1024) continue;

        const buf = await downloadMaterialBuffer(serviceSupabase, att.file_path, "notice-attachments");
        if (!buf) continue;

        const mime = ft.includes("pdf") ? "application/pdf" : ft;
        parts.push({ inlineData: { mimeType: mime, data: buf.toString("base64") } });
        attachedCount++;
      }
    }

    const contextText = `Official Notice for JTEC (Jhenaidah Textile Engineering College, affiliated with BUTEX):
Title: ${notice.title}
Published: ${notice.created_at}
Content: ${notice.content || "(See attached file)"}${attachedCount > 0 ? `\n(${attachedCount} attachment(s) provided above)` : ""}`;

    let instruction = "";
    if (mode === "bn") {
      instruction =
        "\u09A8\u09BF\u099A\u09C7\u09B0 \u09A8\u09BF\u09DF\u09AE \u09AE\u09C7\u09A8\u09C7 \u09B8\u09B9\u099C \u09AC\u09BE\u0982\u09B2\u09BE\u09DF (Bengali script) \u098F\u0987 \u0985\u09AB\u09BF\u09B6\u09BF\u09DF\u09BE\u09B2 \u09A8\u09CB\u099F\u09BF\u09B6\u099F\u09BF\u09B0 \u09AE\u09C2\u09B2 \u09AA\u09DF\u09C7\u09A8\u09CD\u099F\u0997\u09C1\u09B2\u09CB \u09E9\u2013\u09EB\u099F\u09BF \u09AC\u09C1\u09B2\u09C7\u099F \u09AA\u09DF\u09C7\u09A8\u09CD\u099F\u09C7 \u09B2\u09BF\u0996\u09CB:\n" +
        "- \u0995\u09BE\u09A6\u09C7\u09B0 \u099C\u09A8\u09CD\u09AF \u09AA\u09CD\u09B0\u09AF\u09CB\u099C\u09CD\u09AF (\u09AC\u09CD\u09AF\u09BE\u099A/\u09A1\u09BF\u09AA\u09BE\u09B0\u09CD\u099F\u09AE\u09C7\u09A8\u09CD\u099F/\u09B2\u09C7\u09AD\u09C7\u09B2-\u099F\u09BE\u09B0\u09CD\u09AE)\n" +
        "- \u0997\u09C1\u09B0\u09C1\u09A4\u09CD\u09AC\u09AA\u09C2\u09B0\u09CD\u09A3 \u09A4\u09BE\u09B0\u09BF\u0996 \u0993 \u09B8\u09AE\u09DF\u09B8\u09C0\u09AE\u09BE (Deadline)\n" +
        "- \u09B6\u09BF\u0995\u09CD\u09B7\u09BE\u09B0\u09CD\u09A5\u09C0\u09A6\u09C7\u09B0 \u0995\u09B0\u09A3\u09C0\u09DF \u09AC\u09BE \u09AB\u09BF/\u09A1\u0995\u09C1\u09AE\u09C7\u09A8\u09CD\u099F \u09B8\u0982\u0995\u09CD\u09B0\u09BE\u09A8\u09CD\u09A4 \u09A4\u09A5\u09CD\u09AF (\u09AF\u09A6\u09BF \u09A5\u09BE\u0995\u09C7)\n" +
        "\u0997\u09C1\u09B0\u09C1\u09A4\u09CD\u09AC\u09AA\u09C2\u09B0\u09CD\u09A3: \u098F\u0995\u0987 \u09B6\u09AC\u09CD\u09A6\u09C7 \u09AC\u09BE\u0982\u09B2\u09BE \u0993 \u0987\u0982\u09B0\u09C7\u099C\u09BF \u0985\u0995\u09CD\u09B7\u09B0 \u09AE\u09C7\u09B6\u09BE\u09AC\u09C7 \u09A8\u09BE\u0964 \u09E7\u09EB\u09E6 \u09B6\u09AC\u09CD\u09A6\u09C7\u09B0 \u09AE\u09A7\u09CD\u09AF\u09C7 \u09B8\u0982\u0995\u09CD\u09B7\u09C7\u09AA\u09C7 \u09B2\u09BF\u0996\u09CB\u0964";
    } else if (mode === "ask") {
      const q = String(body.question || "").trim();
      if (!q) {
        return NextResponse.json({ success: false, error: "Please enter a question." }, { status: 400 });
      }
      instruction = `Student Question: ${q}
Answer directly and accurately based ONLY on the notice content and attachments above. Reply in the same language the student asked (Bengali script or English). Keep it under 120 words.`;
    } else {
      instruction = `Extract the Key Highlights of this official notice in 3-5 concise bullet points in clear English:
- Target Audience (Batch / Department / Level-Term, if mentioned)
- Important Dates & Deadlines
- Required Student Actions / Fees / Documents (if mentioned)
Keep it under 130 words and strictly factual.`;
    }

    parts.push({ text: `${contextText}\n\n${instruction}` });
    const reply = await callGemini(parts, {
      timeoutMs: attachedCount > 0 ? 42000 : 16000,
      workload: attachedCount > 0 ? "heavy_multimodal" : undefined,
    });

    return NextResponse.json({
      success: true,
      reply: reply.trim(),
      readAttachments: attachedCount,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Failed to analyze notice." },
      { status: 500 }
    );
  }
}