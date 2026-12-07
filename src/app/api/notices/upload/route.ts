import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { getActivePlatformSettings } from "@/lib/platform-settings";
import { getTodayB2BandwidthStatus } from "@/lib/b2-bandwidth";
import {
  createB2UploadPresignedUrl,
  createR2UploadPresignedUrl,
  resolveTargetStorageProvider,
} from "@/lib/material-storage";

const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

const ALLOWED_EXTENSIONS = new Set([
  ".pdf",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".doc",
  ".docx",
]);

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json(
        { success: false, error: "Authentication is required." },
        { status: 401 },
      );
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("id, role")
      .eq("id", user.id)
      .single();

    if (!profile || !["admin", "super_admin"].includes(profile.role)) {
      return NextResponse.json(
        { success: false, error: "You are not authorized to upload notice attachments." },
        { status: 403 },
      );
    }

    const body = await request.json().catch(() => null);
    const title = String(body?.title ?? "").trim();
    const categoryName = String(body?.category_name ?? "").trim();
    const fileName = String(body?.file_name ?? "").trim();
    const fileType = String(body?.file_type ?? "application/octet-stream").trim();
    const fileSize = Number(body?.file_size ?? 0);

    if (!fileName || !Number.isFinite(fileSize) || fileSize <= 0) {
      return NextResponse.json(
        { success: false, error: "Valid attachment metadata is required." },
        { status: 400 },
      );
    }

    if (fileSize > 100 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, error: "Attachment size cannot exceed 100 MB." },
        { status: 400 },
      );
    }

    const extension = fileName.includes(".")
      ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase()
      : "";

    if (!ALLOWED_EXTENSIONS.has(extension) || !ALLOWED_MIME_TYPES.has(fileType)) {
      return NextResponse.json(
        {
          success: false,
          error: "Invalid attachment. Allowed formats: PDF, JPG, JPEG, PNG, WEBP, DOC, or DOCX.",
        },
        { status: 400 },
      );
    }

    const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "attachment";
    const basePath = `staged/${randomUUID()}-${safeFileName}`;

    const [platformSettings, b2Bandwidth] = await Promise.all([
      getActivePlatformSettings(),
      getTodayB2BandwidthStatus().catch(() => null),
    ]);

    const isScheduleNotice = /schedule|routine|exam\s*routine|class\s*routine/i.test(
      `${categoryName} ${title}`,
    );
    const sectionRule = isScheduleNotice
      ? platformSettings.storage_routing_rules.schedules
      : platformSettings.storage_routing_rules.notices;

    const resolved = await resolveTargetStorageProvider({
      rule: sectionRule,
      fileSizeBytes: fileSize,
      b2DailyBandwidthPercent: b2Bandwidth?.percentUsed ?? 0,
    });

    if (resolved.provider === "r2") {
      const r2Prep = await createR2UploadPresignedUrl(`notices/${basePath}`, fileType);
      if (r2Prep) {
        return NextResponse.json({
          success: true,
          filePath: r2Prep.storagePath,
          uploadUrl: r2Prep.uploadUrl,
          storageProvider: "r2",
          routingReason: resolved.reason,
        });
      }
    }

    if (resolved.provider === "b2") {
      const b2Prep = await createB2UploadPresignedUrl(`notices/${basePath}`, fileType);
      if (b2Prep) {
        return NextResponse.json({
          success: true,
          filePath: b2Prep.storagePath,
          uploadUrl: b2Prep.uploadUrl,
          storageProvider: "b2",
          routingReason: resolved.reason,
        });
      }
    }

    return NextResponse.json({
      success: true,
      filePath: basePath,
      storageProvider: "supabase",
      routingReason: resolved.reason,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Could not prepare notice attachment upload.",
      },
      { status: 500 },
    );
  }
}