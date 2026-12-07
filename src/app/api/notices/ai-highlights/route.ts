import { checkRateLimit, rateLimitExceededResponse } from "@/lib/rate-limit";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { downloadMaterialBuffer } from "@/lib/material-storage";
import { extractTextFromPdfBuffer } from "@/lib/pdf-text-extract";
import { callGemini, type GeminiPart } from "@/lib/gemini";

export const maxDuration = 60;

const hotSummaryCache = new Map<string, { reply: string; expiresAt: number }>();
const HOT_CACHE_TTL_MS = 30 * 60 * 1000;

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ success: false, error: "Authentication is required." }, { status: 401 });
    }

    const rl = await checkRateLimit({ key: `ai-highlights:${user.id}`, limit: 15, windowSeconds: 60 });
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

    // 1. Shared cache check for "en" and "bn" so 500 students share 1 AI generation
    if (mode === "en" || mode === "bn") {
      const cacheKey = `${noticeId}:${mode}`;
      const hotHit = hotSummaryCache.get(cacheKey);
      if (hotHit && Date.now() < hotHit.expiresAt) {
        return NextResponse.json({
          success: true,
          reply: hotHit.reply,
          cached: true,
        });
      }

      const dbCol = mode === "bn" ? "ai_summary_bn" : "ai_summary_en";
      const { data: cachedRow, error: cacheColErr } = await serviceSupabase
        .from("notices")
        .select(dbCol)
        .eq("id", noticeId)
        .maybeSingle();

      if (!cacheColErr && cachedRow) {
        const storedText = (cachedRow as unknown as Record<string, unknown>)[dbCol];
        if (typeof storedText === "string" && storedText.trim().length > 0) {
          hotSummaryCache.set(cacheKey, {
            reply: storedText,
            expiresAt: Date.now() + HOT_CACHE_TTL_MS,
          });
          return NextResponse.json({
            success: true,
            reply: storedText,
            cached: true,
          });
        }
      }
    }

    const { data: attachments } = await serviceSupabase
      .from("notice_attachments")
      .select("file_path, file_type, file_size_bytes")
      .eq("notice_id", noticeId);

    const parts: GeminiPart[] = [];
    const extractedPdfTexts: string[] = [];
    let attachedCount = 0;
    let binaryAttachedCount = 0;

    if (attachments && attachments.length > 0) {
      for (const att of attachments.slice(0, 2)) {
        const ft = (att.file_type || "").toLowerCase();
        const isPdf = ft.includes("pdf");
        const isImage = ft.startsWith("image/");
        if ((!isPdf && !isImage) || att.file_size_bytes > 6 * 1024 * 1024) continue;

        const buf = await downloadMaterialBuffer(serviceSupabase, att.file_path, "notice-attachments");
        if (!buf) continue;

        if (isPdf) {
          const textFromPdf = extractTextFromPdfBuffer(buf, 6500);
          if (textFromPdf.length >= 120) {
            extractedPdfTexts.push(textFromPdf);
            attachedCount++;
            continue;
          }
        }

        // Only send raw binary to Gemini Vision if PDF is a scanned image or file is an image (< 4MB)
        if (buf.length <= 4 * 1024 * 1024) {
          const mime = isPdf ? "application/pdf" : ft;
          parts.push({ inlineData: { mimeType: mime, data: buf.toString("base64") } });
          attachedCount++;
          binaryAttachedCount++;
        }
      }
    }

    const pdfSection =
      extractedPdfTexts.length > 0
        ? `\n\nExtracted Attachment Text:\n${extractedPdfTexts.join("\n---\n")}`
        : "";

    const contextText = `Official Notice for JTEC (Jhenaidah Textile Engineering College, affiliated with BUTEX):
Title: ${notice.title}
Published: ${notice.created_at}
Content: ${notice.content || "(See attached file)"}${
      binaryAttachedCount > 0 ? `\n(${binaryAttachedCount} scanned attachment(s) provided above)` : ""
    }${pdfSection}`;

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
      instruction = `Summarize the Key Highlights of this notice and any attached PDF/image in 3-5 concise bullet points in clear English:
- If it is an administrative/exam notice: state Target Audience, Important Dates/Deadlines, and Required Student Actions/Fees.
- If the attachment is a study note, syllabus, or academic document: summarize its core subject and main topics covered.
Keep it under 140 words and strictly factual.`;
    }

    parts.push({ text: `${contextText}\n\n${instruction}` });
    const reply = await callGemini(parts, {
      timeoutMs: binaryAttachedCount > 0 ? 38000 : 16000,
    });

    const cleanReply = reply.trim();

    if ((mode === "en" || mode === "bn") && cleanReply.length > 0) {
      hotSummaryCache.set(`${noticeId}:${mode}`, {
        reply: cleanReply,
        expiresAt: Date.now() + HOT_CACHE_TTL_MS,
      });

      const dbCol = mode === "bn" ? "ai_summary_bn" : "ai_summary_en";
      await serviceSupabase
        .from("notices")
        .update({ [dbCol]: cleanReply } as Record<string, unknown>)
        .eq("id", noticeId);
    }

    return NextResponse.json({
      success: true,
      reply: cleanReply,
      readAttachments: attachedCount,
    });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : "Failed to analyze notice." },
      { status: 500 }
    );
  }
}