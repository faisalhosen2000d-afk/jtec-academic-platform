"use client";

import { useState, useEffect, useRef } from "react";
import { publishNotice } from "@/server/actions/notices";
import { createClient } from "@/lib/supabase/client";
import { compressFileForUpload } from "@/lib/client-file-compressor";
import { Button } from "@/components/ui/button";
import {
  ChevronDown,
  Check,
  CheckCircle2,
  Cloud,
  Loader2,
  Paperclip,
  Pin,
  X,
} from "lucide-react";

type Option = {
  id: string;
  name: string;
};

type TermOption = Option & {
  level_id: string;
};

type NoticeCreateFormProps = {
  departments: Option[];
  categories: Option[];
  batches: Option[];
  levels: Option[];
  terms: TermOption[];
  canPublish: boolean;
};

type CloudProviderKey = "r2" | "b2" | "supabase";

const CLOUD_NODES: Array<{
  key: CloudProviderKey;
  name: string;
  tag: string;
  activeBorder: string;
  activeBg: string;
  activeGlow: string;
  dotColor: string;
  pingColor: string;
  textColor: string;
}> = [
  {
    key: "r2",
    name: "Cloudflare R2",
    tag: "High-Speed",
    activeBorder: "border-orange-400/80",
    activeBg: "bg-orange-500/15",
    activeGlow: "shadow-[0_0_20px_rgba(251,146,60,0.42)]",
    dotColor: "bg-orange-400",
    pingColor: "bg-orange-400",
    textColor: "text-orange-200",
  },
  {
    key: "b2",
    name: "Backblaze B2",
    tag: "Compact",
    activeBorder: "border-cyan-400/80",
    activeBg: "bg-cyan-500/15",
    activeGlow: "shadow-[0_0_20px_rgba(34,211,238,0.42)]",
    dotColor: "bg-cyan-400",
    pingColor: "bg-cyan-400",
    textColor: "text-cyan-200",
  },
  {
    key: "supabase",
    name: "Supabase",
    tag: "Backup",
    activeBorder: "border-emerald-400/80",
    activeBg: "bg-emerald-500/15",
    activeGlow: "shadow-[0_0_20px_rgba(16,185,129,0.42)]",
    dotColor: "bg-emerald-400",
    pingColor: "bg-emerald-400",
    textColor: "text-emerald-200",
  },
];

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function ModernDropdown({
  name,
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
}: {
  name?: string;
  value: string;
  onChange: (val: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, []);

  const selectedLabel =
    options.find((o) => o.value === value)?.label || placeholder;

  return (
    <div ref={containerRef} className="relative">
      {name && <input type="hidden" name={name} value={value} />}
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`flex h-10 w-full items-center justify-between gap-2 rounded-xl border px-3.5 text-xs font-medium transition-all ${
          disabled
            ? "cursor-not-allowed border-slate-800 bg-slate-950/50 text-slate-500 opacity-60"
            : open
              ? "cursor-pointer border-cyan-400/80 bg-slate-900 text-white ring-2 ring-cyan-500/20"
              : "cursor-pointer border-cyan-500/25 bg-gradient-to-r from-slate-950 via-cyan-950/25 to-slate-950 text-slate-200 hover:border-cyan-400/50"
        }`}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform duration-200 ${
            open ? "rotate-180 text-cyan-400" : ""
          }`}
        />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 z-50 mt-2 max-h-56 overflow-y-auto rounded-2xl border border-slate-700/80 bg-[#0B1224]/95 p-1.5 shadow-2xl backdrop-blur-xl">
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-cyan-500/15 font-semibold text-cyan-300"
                    : "text-slate-300 hover:bg-slate-800/80 hover:text-white"
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-cyan-400" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function NoticeCreateForm({
  departments,
  categories,
  batches,
  levels,
  terms,
  canPublish,
}: NoticeCreateFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeXhrRef = useRef<XMLHttpRequest | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [messageType, setMessageType] = useState<"success" | "error">("error");

  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [selectedLevelId, setSelectedLevelId] = useState("");
  const [selectedTermId, setSelectedTermId] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [customCategoryName, setCustomCategoryName] = useState("");
  const [isPinned, setIsPinned] = useState(false);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [compressionNote, setCompressionNote] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    stage: "idle" | "preparing" | "uploading" | "finalizing" | "done";
    percent: number;
    loadedBytes: number;
    totalBytes: number;
    speedBps: number;
    provider?: CloudProviderKey | null;
    providerLabel?: string;
  }>({
    stage: "idle",
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    provider: null,
  });

  const hasDepartment = Boolean(selectedDepartmentId);
  const selectedCategoryObj = categories.find((c) => c.id === selectedCategoryId);
  const isOthersCategory = selectedCategoryObj?.name === "Others";

  const visibleTerms = selectedLevelId
    ? terms.filter((term) => term.level_id === selectedLevelId)
    : [];

  function handleDepartmentChange(value: string) {
    setSelectedDepartmentId(value);
    setSelectedBatchId("");
    setSelectedLevelId("");
    setSelectedTermId("");
  }

  function handleLevelChange(value: string) {
    setSelectedLevelId(value);
    setSelectedTermId("");
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] || null;
    setCompressionNote(null);
    setUploadProgress({
      stage: "idle",
      percent: 0,
      loadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      provider: null,
    });
    if (!picked) {
      setSelectedFile(null);
      return;
    }

    const result = await compressFileForUpload(picked);
    setSelectedFile(result.file);
    if (result.compressed) {
      setCompressionNote(
        `Auto-compressed ${formatBytes(result.originalSize)} → ${formatBytes(result.finalSize)} (-${result.savedPercent}%)`,
      );
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isSubmitting || !canPublish) return;

    setIsSubmitting(true);
    setMessage(null);

    try {
      const formData = new FormData(e.currentTarget);
      const title = String(formData.get("title") ?? "").trim();
      const resolvedCategoryName = isOthersCategory
        ? customCategoryName.trim()
        : selectedCategoryObj?.name ?? "";

      if (selectedFile) {
        setUploadProgress({
          stage: "preparing",
          percent: 6,
          loadedBytes: 0,
          totalBytes: selectedFile.size,
          speedBps: 0,
          provider: null,
        });

        const prepRes = await fetch("/api/notices/upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            category_name: resolvedCategoryName,
            file_name: selectedFile.name,
            file_type: selectedFile.type || "application/octet-stream",
            file_size: selectedFile.size,
          }),
        });
        const prepData = await prepRes.json();
        if (!prepRes.ok || !prepData.success) {
          throw new Error(prepData?.error || "Could not prepare attachment upload.");
        }

        const resolvedProvider: CloudProviderKey =
          prepData.storageProvider === "r2"
            ? "r2"
            : prepData.storageProvider === "b2"
              ? "b2"
              : "supabase";
        const providerLabel =
          resolvedProvider === "r2"
            ? "Cloudflare R2"
            : resolvedProvider === "b2"
              ? "Backblaze B2"
              : "Supabase Storage";

        setUploadProgress({
          stage: "uploading",
          percent: 10,
          loadedBytes: 0,
          totalBytes: selectedFile.size,
          speedBps: 0,
          provider: resolvedProvider,
          providerLabel,
        });

        if (typeof prepData.uploadUrl === "string" && prepData.uploadUrl.length > 0) {
          await new Promise<void>((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            activeXhrRef.current = xhr;
            const startedAt = performance.now();

            xhr.open("PUT", prepData.uploadUrl, true);
            xhr.setRequestHeader("Content-Type", selectedFile.type || "application/octet-stream");

            xhr.upload.onprogress = (ev) => {
              if (!ev.lengthComputable || ev.total <= 0) return;
              const elapsedSec = Math.max(0.25, (performance.now() - startedAt) / 1000);
              const speedBps = ev.loaded / elapsedSec;
              const pct = Math.min(92, Math.max(10, Math.round((ev.loaded / ev.total) * 92)));
              setUploadProgress({
                stage: "uploading",
                percent: pct,
                loadedBytes: ev.loaded,
                totalBytes: ev.total,
                speedBps,
                provider: resolvedProvider,
                providerLabel,
              });
            };

            xhr.onload = () => {
              activeXhrRef.current = null;
              if (xhr.status >= 200 && xhr.status < 300) resolve();
              else reject(new Error("Cloud attachment upload failed."));
            };
            xhr.onerror = () => {
              activeXhrRef.current = null;
              reject(new Error("Network error while uploading attachment."));
            };
            xhr.onabort = () => {
              activeXhrRef.current = null;
              reject(new Error("__UPLOAD_CANCELLED__"));
            };
            xhr.send(selectedFile);
          });
        } else {
          const sb = createClient();
          const { error: sbErr } = await sb.storage
            .from("notice-attachments")
            .upload(prepData.filePath, selectedFile, {
              contentType: selectedFile.type || "application/octet-stream",
              upsert: false,
            });
          if (sbErr) throw new Error(sbErr.message || "Storage upload failed.");
        }

        setUploadProgress((prev) => ({
          ...prev,
          stage: "finalizing",
          percent: 96,
          loadedBytes: selectedFile.size,
          totalBytes: selectedFile.size,
        }));

        formData.delete("attachment");
        formData.set("preuploaded_file_path", prepData.filePath);
        formData.set("preuploaded_file_type", selectedFile.type || "application/octet-stream");
        formData.set("preuploaded_file_size", String(selectedFile.size));
      }

      const result = await publishNotice(formData);

      if (result.success) {
        if (selectedFile) {
          setUploadProgress((prev) => ({
            ...prev,
            stage: "done",
            percent: 100,
            loadedBytes: selectedFile.size,
            totalBytes: selectedFile.size,
          }));
        }
        setMessageType("success");
        setMessage("Notice published successfully.");
        formRef.current?.reset();
        setSelectedDepartmentId("");
        setSelectedBatchId("");
        setSelectedLevelId("");
        setSelectedTermId("");
        setSelectedCategoryId("");
        setCustomCategoryName("");
        setIsPinned(false);
        setSelectedFile(null);
        setCompressionNote(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      } else {
        setUploadProgress((prev) => ({ ...prev, stage: "idle", provider: null }));
        setMessageType("error");
        setMessage(result.error || "Failed to publish notice.");
      }
    } catch (err) {
      if (err instanceof Error && err.message === "__UPLOAD_CANCELLED__") {
        setUploadProgress({
          stage: "idle",
          percent: 0,
          loadedBytes: 0,
          totalBytes: 0,
          speedBps: 0,
          provider: null,
        });
        setMessageType("error");
        setMessage("Attachment upload cancelled.");
      } else {
        setUploadProgress((prev) => ({ ...prev, stage: "idle", provider: null }));
        setMessageType("error");
        setMessage(
          err instanceof Error && err.message
            ? err.message
            : "Unexpected error while publishing notice.",
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} className="space-y-4">
      {message && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            messageType === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {message}
        </div>
      )}

      {/* Floating Notched Notice Title */}
      <div className="relative pt-1">
        <input
          id="notice-title"
          name="title"
          type="text"
          required
          disabled={isSubmitting || !canPublish}
          placeholder=" "
          className="peer h-11 w-full rounded-xl border border-slate-700/80 bg-slate-950/90 px-3.5 text-sm text-white placeholder-transparent transition-all focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/25 focus:shadow-[0_0_20px_rgba(6,182,212,0.18)]"
        />
        <label
          htmlFor="notice-title"
          className="pointer-events-none absolute left-3.5 top-4 text-xs font-medium text-slate-400 transition-all duration-200 peer-focus:-top-1.5 peer-focus:left-3 peer-focus:bg-[#0A1020] peer-focus:px-1.5 peer-focus:text-[11px] peer-focus:font-semibold peer-focus:text-cyan-400 peer-[:not(:placeholder-shown)]:-top-1.5 peer-[:not(:placeholder-shown)]:left-3 peer-[:not(:placeholder-shown)]:bg-[#0A1020] peer-[:not(:placeholder-shown)]:px-1.5 peer-[:not(:placeholder-shown)]:text-[11px] peer-[:not(:placeholder-shown)]:font-semibold peer-[:not(:placeholder-shown)]:text-cyan-400"
        >
          Notice Title
        </label>
      </div>

      {/* Category & Department (2-col clean grid) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Category
          </label>
          <ModernDropdown
            name="category_id"
            value={selectedCategoryId}
            onChange={(val) => {
              setSelectedCategoryId(val);
              const cat = categories.find((c) => c.id === val);
              if (cat?.name !== "Others") setCustomCategoryName("");
            }}
            disabled={isSubmitting || !canPublish}
            placeholder="No Category"
            options={[
              { value: "", label: "No Category" },
              ...categories
                .filter((c) => c.name !== "Others")
                .map((c) => ({ value: c.id, label: c.name })),
              ...categories
                .filter((c) => c.name === "Others")
                .map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Target Scope
          </label>
          <ModernDropdown
            name="target_department_id"
            value={selectedDepartmentId}
            onChange={handleDepartmentChange}
            disabled={isSubmitting || !canPublish}
            placeholder="All Students"
            options={[
              { value: "", label: "All Students" },
              ...departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
          />
        </div>
      </div>

      {isOthersCategory && (
        <div className="relative pt-1">
          <input
            id="notice-custom-category"
            name="custom_category"
            type="text"
            required
            value={customCategoryName}
            onChange={(e) => setCustomCategoryName(e.target.value)}
            disabled={isSubmitting || !canPublish}
            placeholder=" "
            className="peer h-10 w-full rounded-xl border border-slate-700/80 bg-slate-950/90 px-3.5 text-xs text-white placeholder-transparent transition-all focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/20"
          />
          <label
            htmlFor="notice-custom-category"
            className="pointer-events-none absolute left-3.5 top-3.5 text-xs font-medium text-slate-400 transition-all duration-200 peer-focus:-top-1.5 peer-focus:left-3 peer-focus:bg-[#0A1020] peer-focus:px-1.5 peer-focus:text-[10px] peer-focus:font-semibold peer-focus:text-cyan-400 peer-[:not(:placeholder-shown)]:-top-1.5 peer-[:not(:placeholder-shown)]:left-3 peer-[:not(:placeholder-shown)]:bg-[#0A1020] peer-[:not(:placeholder-shown)]:px-1.5 peer-[:not(:placeholder-shown)]:text-[10px] peer-[:not(:placeholder-shown)]:text-cyan-400"
          >
            Custom Category Name
          </label>
        </div>
      )}

      {/* Optional Batch / Level / Term */}
      {hasDepartment && (
        <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Batch
            </label>
            <ModernDropdown
              name="target_batch_id"
              value={selectedBatchId}
              onChange={setSelectedBatchId}
              disabled={isSubmitting || !canPublish}
              placeholder="All Batches"
              options={[
                { value: "", label: "All Batches" },
                ...batches.map((b) => ({ value: b.id, label: b.name })),
              ]}
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Level
            </label>
            <ModernDropdown
              name="target_level_id"
              value={selectedLevelId}
              onChange={handleLevelChange}
              disabled={isSubmitting || !canPublish}
              placeholder="All Levels"
              options={[
                { value: "", label: "All Levels" },
                ...levels.map((l) => ({ value: l.id, label: l.name })),
              ]}
            />
          </div>

          <div className="space-y-1 sm:col-span-2">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Term
            </label>
            <ModernDropdown
              name="target_term_id"
              value={selectedTermId}
              onChange={setSelectedTermId}
              disabled={isSubmitting || !canPublish || !selectedLevelId}
              placeholder={selectedLevelId ? "All Terms" : "Select a Level First"}
              options={[
                {
                  value: "",
                  label: selectedLevelId ? "All Terms" : "Select a Level First",
                },
                ...visibleTerms.map((t) => ({ value: t.id, label: t.name })),
              ]}
            />
          </div>
        </div>
      )}

      {/* Floating Notched Notice Content */}
      <div className="relative pt-1">
        <textarea
          id="notice-content"
          name="content"
          rows={3}
          required
          disabled={isSubmitting || !canPublish}
          placeholder=" "
          className="peer w-full rounded-xl border border-slate-700/80 bg-slate-950/90 px-3.5 py-3 text-sm text-white placeholder-transparent transition-all focus:border-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/25 focus:shadow-[0_0_20px_rgba(6,182,212,0.18)]"
        />
        <label
          htmlFor="notice-content"
          className="pointer-events-none absolute left-3.5 top-4 text-xs font-medium text-slate-400 transition-all duration-200 peer-focus:-top-1.5 peer-focus:left-3 peer-focus:bg-[#0A1020] peer-focus:px-1.5 peer-focus:text-[11px] peer-focus:font-semibold peer-focus:text-cyan-400 peer-[:not(:placeholder-shown)]:-top-1.5 peer-[:not(:placeholder-shown)]:left-3 peer-[:not(:placeholder-shown)]:bg-[#0A1020] peer-[:not(:placeholder-shown)]:px-1.5 peer-[:not(:placeholder-shown)]:text-[11px] peer-[:not(:placeholder-shown)]:font-semibold peer-[:not(:placeholder-shown)]:text-cyan-400"
        >
          Notice Content
        </label>
      </div>

      {/* Compact Attachment + Amber Pin Toggle Row */}
      <div className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Paperclip className="h-4 w-4 shrink-0 text-cyan-400" />
            <input
              ref={fileInputRef}
              id="notice-attachment"
              name="attachment"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"
              disabled={isSubmitting || !canPublish}
              onChange={(e) => {
                void handleFileChange(e);
              }}
              className="w-full text-xs text-slate-400 file:mr-3 file:rounded-lg file:border file:border-cyan-500/30 file:bg-cyan-500/15 file:px-2.5 file:py-1 file:text-[11px] file:font-semibold file:text-cyan-300 hover:file:bg-cyan-500/25 cursor-pointer"
            />
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <input type="hidden" name="is_pinned" value={isPinned ? "on" : ""} />
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-300">
              <Pin className="h-3.5 w-3.5 text-amber-400" />
              Pin to Top
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={isPinned}
              onClick={() => setIsPinned(!isPinned)}
              disabled={isSubmitting || !canPublish}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                isPinned
                  ? "bg-amber-500 shadow-[0_0_12px_rgba(245,158,11,0.5)]"
                  : "bg-slate-700"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-200 ${
                  isPinned ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>

        {compressionNote && (
          <div className="inline-block rounded-full border border-cyan-400/40 bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-cyan-200">
            {compressionNote}
          </div>
        )}
      </div>

      {/* 3-Node Live Cloud Routing Visualizer (shown during attachment upload) */}
      {uploadProgress.stage !== "idle" && (
        <div className="space-y-3 rounded-xl border border-cyan-500/35 bg-[#060A12] p-3.5 shadow-[0_0_24px_rgba(34,211,238,0.08)]">
          <style>{`
            @keyframes noticeShimmer {
              100% { transform: translateX(100%); }
            }
          `}</style>

          <div className="grid grid-cols-3 gap-2">
            {CLOUD_NODES.map((node) => {
              const isPreparing = uploadProgress.stage === "preparing";
              const isActive = uploadProgress.provider === node.key;
              const isUploadingNow =
                isActive &&
                (uploadProgress.stage === "uploading" ||
                  uploadProgress.stage === "finalizing");
              const isSaved = isActive && uploadProgress.stage === "done";

              return (
                <div
                  key={node.key}
                  className={`relative overflow-hidden rounded-lg border px-2 py-1.5 transition-all duration-300 ${
                    isActive
                      ? `${node.activeBorder} ${node.activeBg} ${node.activeGlow} scale-[1.02]`
                      : isPreparing
                        ? "border-slate-700/80 bg-[#0E172A] animate-pulse"
                        : "border-slate-800/80 bg-[#0A1020]/70 opacity-45"
                  }`}
                >
                  {isUploadingNow && (
                    <div className="pointer-events-none absolute inset-0 -translate-x-full animate-[noticeShimmer_1.4s_infinite] bg-gradient-to-r from-transparent via-white/15 to-transparent" />
                  )}

                  <div className="relative flex items-center justify-between gap-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                        {isUploadingNow && (
                          <span
                            className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-80 ${node.pingColor}`}
                          />
                        )}
                        <span
                          className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                            isActive
                              ? node.dotColor
                              : isPreparing
                                ? "bg-slate-400"
                                : "bg-slate-600"
                          }`}
                        />
                      </span>
                      <span
                        className={`truncate text-[10px] font-bold ${
                          isActive ? node.textColor : "text-slate-400"
                        }`}
                      >
                        {node.name}
                      </span>
                    </div>
                    <Cloud
                      className={`hidden h-3 w-3 shrink-0 sm:block ${
                        isActive ? node.textColor : "text-slate-600"
                      }`}
                    />
                  </div>

                  <div className="relative mt-0.5 flex items-center justify-between text-[9px]">
                    <span className={isActive ? "font-semibold text-slate-200" : "text-slate-500"}>
                      {isSaved
                        ? "Saved ✓"
                        : isUploadingNow
                          ? "Active · Uploading"
                          : isPreparing
                            ? "Routing..."
                            : "Standby"}
                    </span>
                    <span className="hidden text-slate-500 sm:inline">{node.tag}</span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-slate-100">
              {uploadProgress.stage === "done" ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
              )}
              <span>
                {uploadProgress.stage === "preparing"
                  ? "1/3 Smart Router analyzing attachment..."
                  : uploadProgress.stage === "uploading"
                    ? `2/3 Uploading to ${uploadProgress.providerLabel ?? "Cloud"}...`
                    : uploadProgress.stage === "finalizing"
                      ? "3/3 Publishing notice & notifications..."
                      : `Published via ${uploadProgress.providerLabel ?? "Cloud"} (100%)`}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-cyan-300">
                {uploadProgress.percent}%
              </span>
              {uploadProgress.stage === "uploading" && (
                <button
                  type="button"
                  onClick={() => activeXhrRef.current?.abort()}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-300 transition hover:bg-rose-500/20"
                >
                  <X className="h-3 w-3" />
                  Cancel
                </button>
              )}
            </div>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all duration-150 ${
                uploadProgress.stage === "done"
                  ? "bg-emerald-400"
                  : uploadProgress.provider === "r2"
                    ? "bg-gradient-to-r from-orange-400 via-amber-400 to-yellow-300"
                    : uploadProgress.provider === "b2"
                      ? "bg-gradient-to-r from-cyan-400 via-sky-400 to-teal-300"
                      : "bg-gradient-to-r from-emerald-400 via-teal-400 to-cyan-300"
              }`}
              style={{ width: `${uploadProgress.percent}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              {formatBytes(uploadProgress.loadedBytes)} / {formatBytes(uploadProgress.totalBytes)}
            </span>
            <span>
              {uploadProgress.stage === "uploading" && uploadProgress.speedBps > 0
                ? `${formatBytes(uploadProgress.speedBps)}/s`
                : uploadProgress.stage === "done"
                  ? "Attachment saved & live"
                  : "Connecting..."}
            </span>
          </div>
        </div>
      )}

      {/* Glowing Cyan Publish Button */}
      <Button
        type="submit"
        disabled={isSubmitting || !canPublish}
        className="w-full h-11 rounded-xl bg-gradient-to-r from-cyan-400 to-cyan-500 hover:from-cyan-300 hover:to-cyan-400 text-slate-950 font-bold text-sm shadow-[0_0_24px_rgba(6,182,212,0.35)] hover:shadow-[0_0_36px_rgba(6,182,212,0.55)] transition-all cursor-pointer"
      >
        {isSubmitting ? "Publishing Notice..." : "Publish Notice"}
      </Button>
    </form>
  );
}