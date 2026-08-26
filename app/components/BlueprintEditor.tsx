"use client";

import { useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import {
  BLUEPRINT_DIFFICULTIES,
  blueprintStoragePrefix,
  emptyBlueprintDraft,
  emptyBlueprintStep,
  type BlueprintDraft,
  type BlueprintDifficulty,
  type BlueprintStep,
} from "@/lib/blueprints";
import {
  ArrowDown,
  ArrowUp,
  DraftingCompass,
  Loader2,
  Paperclip,
  Plus,
  Trash2,
  X,
} from "lucide-react";

/**
 * Creator-side blueprint form.
 *
 * Controlled on purpose: the upload page has no asset id yet when the creator
 * fills this in, so the draft lives in the parent and is saved once the
 * listing exists. `null` means no blueprint is attached.
 *
 * A blueprint can be steps, a file, or both — creators hand over whatever they
 * actually have, and `validateBlueprintDraft` only insists on one of the two.
 */
export default function BlueprintEditor({
  value,
  onChange,
  userId,
  parentLabel = "asset",
  disabled,
}: {
  value: BlueprintDraft | null;
  onChange: (draft: BlueprintDraft | null) => void;
  userId: string;
  parentLabel?: "asset" | "bundle";
  disabled?: boolean;
}) {
  const [uploadingFile, setUploadingFile] = useState(false);
  const [uploadingStep, setUploadingStep] = useState<number | null>(null);
  const [toolInput, setToolInput] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const enabled = value !== null;

  function patch(updates: Partial<BlueprintDraft>) {
    if (!value) return;
    onChange({ ...value, ...updates });
  }

  function patchStep(index: number, updates: Partial<BlueprintStep>) {
    if (!value) return;
    const steps = value.steps.map((step, i) =>
      i === index ? { ...step, ...updates } : step,
    );
    onChange({ ...value, steps });
  }

  function addStep() {
    if (!value) return;
    onChange({
      ...value,
      steps: [...value.steps, emptyBlueprintStep(value.steps.length)],
    });
  }

  function removeStep(index: number) {
    if (!value) return;
    const steps = value.steps
      .filter((_, i) => i !== index)
      .map((step, i) => ({ ...step, position: i }));
    onChange({ ...value, steps });
  }

  function moveStep(index: number, direction: -1 | 1) {
    if (!value) return;
    const target = index + direction;
    if (target < 0 || target >= value.steps.length) return;

    const steps = [...value.steps];
    [steps[index], steps[target]] = [steps[target], steps[index]];
    onChange({
      ...value,
      steps: steps.map((step, i) => ({ ...step, position: i })),
    });
  }

  async function uploadToStorage(file: File) {
    const extension = file.name.split(".").pop() || "bin";
    const path = `${blueprintStoragePrefix(userId)}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${extension}`;

    const { error } = await supabase.storage.from("assets").upload(path, file);
    if (error) throw error;
    return path;
  }

  async function handleFileUpload(file: File) {
    setUploadError(null);
    setUploadingFile(true);
    try {
      const path = await uploadToStorage(file);
      patch({ file_path: path, file_name: file.name, file_size: file.size });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
    setUploadingFile(false);
  }

  async function handleStepAttachment(index: number, file: File) {
    setUploadError(null);
    setUploadingStep(index);
    try {
      const path = await uploadToStorage(file);
      patchStep(index, {
        attachment_path: path,
        attachment_name: file.name,
        attachment_type: file.type || null,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
    setUploadingStep(null);
  }

  function addTool() {
    const tool = toolInput.trim();
    if (!tool || !value) return;
    if (value.tools.includes(tool)) {
      setToolInput("");
      return;
    }
    patch({ tools: [...value.tools, tool] });
    setToolInput("");
  }

  return (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
      {/* Header / toggle */}
      <div className="flex items-start gap-3 p-4">
        <div className="w-9 h-9 flex-shrink-0 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center">
          <DraftingCompass className="w-4 h-4 text-amber-300" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-white/90">Blueprint</h3>
          <p className="text-[11.5px] text-gray-500 leading-[1.6] mt-0.5">
            Show buyers how this {parentLabel} was made — the steps you followed,
            the prompts you used, or the project files themselves. Listings with
            a blueprint are marked on the marketplace.
          </p>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(enabled ? null : emptyBlueprintDraft())}
          className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-[12px] font-medium transition-all disabled:opacity-50 ${
            enabled
              ? "bg-white/[0.06] border border-white/[0.1] text-gray-300 hover:bg-white/[0.1]"
              : "bg-amber-500/90 text-black hover:bg-amber-400"
          }`}
        >
          {enabled ? "Remove" : "Add blueprint"}
        </button>
      </div>

      {enabled && value && (
        <div className="border-t border-white/[0.06] p-4 space-y-5">
          {/* ── Basics ───────────────────────────────────────────────── */}
          <div className="space-y-3">
            <Field label="Title" required>
              <input
                value={value.title}
                onChange={(e) => patch({ title: e.target.value })}
                disabled={disabled}
                placeholder="How I made this in 6 steps"
                className={inputClass}
              />
            </Field>

            <Field label="Summary">
              <textarea
                value={value.summary}
                onChange={(e) => patch({ summary: e.target.value })}
                disabled={disabled}
                rows={2}
                placeholder="What a buyer walks away able to do."
                className={`${inputClass} resize-y`}
              />
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Difficulty">
                <select
                  value={value.difficulty}
                  onChange={(e) =>
                    patch({
                      difficulty: e.target.value as BlueprintDifficulty | "",
                    })
                  }
                  disabled={disabled}
                  className={inputClass}
                >
                  <option value="">Not specified</option>
                  {BLUEPRINT_DIFFICULTIES.map((level) => (
                    <option key={level.value} value={level.value}>
                      {level.label}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Time to reproduce (minutes)">
                <input
                  type="number"
                  min={1}
                  value={value.estimated_minutes}
                  onChange={(e) => patch({ estimated_minutes: e.target.value })}
                  disabled={disabled}
                  placeholder="45"
                  className={inputClass}
                />
              </Field>
            </div>

            <Field label="Tools & models used">
              <div className="flex gap-2">
                <input
                  value={toolInput}
                  onChange={(e) => setToolInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addTool();
                    }
                  }}
                  disabled={disabled}
                  placeholder="Midjourney, After Effects…"
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={addTool}
                  disabled={disabled}
                  className="px-3 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[12px] text-gray-300 hover:bg-white/[0.1] disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              {value.tools.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {value.tools.map((tool) => (
                    <span
                      key={tool}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-white/[0.09] bg-white/[0.03] text-[11px] text-gray-400"
                    >
                      {tool}
                      <button
                        type="button"
                        onClick={() =>
                          patch({ tools: value.tools.filter((t) => t !== tool) })
                        }
                        className="text-gray-600 hover:text-gray-300"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </Field>
          </div>

          {/* ── Pricing ──────────────────────────────────────────────── */}
          <div className="space-y-2">
            <p className="text-[11px] uppercase tracking-wide text-gray-600 font-medium">
              How it&apos;s sold
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <AccessOption
                active={value.access_mode === "included"}
                onClick={() =>
                  patch({ access_mode: "included", price_dollars: "" })
                }
                disabled={disabled}
                title="Included"
                description={`Unlocks free with the ${parentLabel}. Sells the listing itself.`}
              />
              <AccessOption
                active={value.access_mode === "paid"}
                onClick={() => patch({ access_mode: "paid" })}
                disabled={disabled}
                title="Sold separately"
                description="Buyers pay for the blueprint on its own."
              />
            </div>

            {value.access_mode === "paid" && (
              <div className="pt-1">
                <Field label="Blueprint price (USD)" required>
                  <input
                    type="number"
                    min="0.5"
                    step="0.01"
                    value={value.price_dollars}
                    onChange={(e) => patch({ price_dollars: e.target.value })}
                    disabled={disabled}
                    placeholder="12.00"
                    className={inputClass}
                  />
                </Field>
              </div>
            )}
          </div>

          {/* ── Steps ────────────────────────────────────────────────── */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-wide text-gray-600 font-medium">
                Steps
              </p>
              <button
                type="button"
                onClick={addStep}
                disabled={disabled}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[11.5px] text-gray-300 hover:bg-white/[0.1] disabled:opacity-50"
              >
                <Plus className="w-3 h-3" />
                Add step
              </button>
            </div>

            {value.steps.length === 0 ? (
              <p className="text-[11.5px] text-gray-600 leading-[1.6] py-2">
                No steps yet. Add them one by one, or skip straight to attaching
                a file below — a blueprint needs either.
              </p>
            ) : (
              <div className="space-y-2">
                {value.steps.map((step, index) => (
                  <div
                    key={index}
                    className="rounded-xl border border-white/[0.07] bg-black/20 p-3 space-y-2.5"
                  >
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 flex-shrink-0 rounded-md bg-amber-500/15 border border-amber-400/20 text-[11px] font-semibold text-amber-300 flex items-center justify-center">
                        {index + 1}
                      </span>
                      <input
                        value={step.title}
                        onChange={(e) =>
                          patchStep(index, { title: e.target.value })
                        }
                        disabled={disabled}
                        placeholder="Step title"
                        className={`${inputClass} flex-1`}
                      />
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <IconButton
                          onClick={() => moveStep(index, -1)}
                          disabled={disabled || index === 0}
                          label="Move up"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </IconButton>
                        <IconButton
                          onClick={() => moveStep(index, 1)}
                          disabled={disabled || index === value.steps.length - 1}
                          label="Move down"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </IconButton>
                        <IconButton
                          onClick={() => removeStep(index)}
                          disabled={disabled}
                          label="Remove step"
                          danger
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </IconButton>
                      </div>
                    </div>

                    <textarea
                      value={step.body ?? ""}
                      onChange={(e) => patchStep(index, { body: e.target.value })}
                      disabled={disabled}
                      rows={2}
                      placeholder="What you did, and why."
                      className={`${inputClass} resize-y`}
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-2">
                      <textarea
                        value={step.prompt_text ?? ""}
                        onChange={(e) =>
                          patchStep(index, { prompt_text: e.target.value })
                        }
                        disabled={disabled}
                        rows={2}
                        placeholder="Prompt used for this step (optional)"
                        className={`${inputClass} font-mono text-[11.5px] resize-y`}
                      />
                      <input
                        value={step.tool_name ?? ""}
                        onChange={(e) =>
                          patchStep(index, { tool_name: e.target.value })
                        }
                        disabled={disabled}
                        placeholder="Tool / model"
                        className={inputClass}
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-white/[0.09] text-[11.5px] text-gray-400 hover:bg-white/[0.08] cursor-pointer">
                        {uploadingStep === index ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Paperclip className="w-3 h-3" />
                        )}
                        {step.attachment_name ? "Replace" : "Attach"}
                        <input
                          type="file"
                          className="hidden"
                          disabled={disabled || uploadingStep !== null}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void handleStepAttachment(index, file);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      {step.attachment_name && (
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-gray-500 truncate min-w-0">
                          <span className="truncate">{step.attachment_name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              patchStep(index, {
                                attachment_path: null,
                                attachment_name: null,
                                attachment_type: null,
                              })
                            }
                            className="text-gray-600 hover:text-gray-300 flex-shrink-0"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── Project file ─────────────────────────────────────────── */}
          <div className="space-y-2">
            <p className="text-[11px] uppercase tracking-wide text-gray-600 font-medium">
              Project file
            </p>
            {value.file_name ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/[0.07] bg-black/20 px-3 py-2">
                <Paperclip className="w-3.5 h-3.5 text-gray-500 flex-shrink-0" />
                <span className="text-[12px] text-gray-300 truncate flex-1 min-w-0">
                  {value.file_name}
                </span>
                {value.file_size ? (
                  <span className="text-[11px] text-gray-600 flex-shrink-0">
                    {(value.file_size / 1024 / 1024).toFixed(1)} MB
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    patch({ file_path: null, file_name: null, file_size: null })
                  }
                  className="text-gray-600 hover:text-red-400 flex-shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={disabled || uploadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="w-full rounded-xl border border-dashed border-white/[0.12] bg-black/20 px-3 py-4 text-[12px] text-gray-500 hover:border-white/25 hover:text-gray-300 transition-colors disabled:opacity-50"
              >
                {uploadingFile ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Uploading…
                  </span>
                ) : (
                  "Attach project files, a PDF walkthrough, or a .zip"
                )}
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleFileUpload(file);
                e.target.value = "";
              }}
            />
          </div>

          {uploadError && (
            <p className="text-[11.5px] text-red-400">{uploadError}</p>
          )}

          <label className="flex items-center gap-2 text-[12px] text-gray-400 cursor-pointer">
            <input
              type="checkbox"
              checked={value.is_published}
              onChange={(e) => patch({ is_published: e.target.checked })}
              disabled={disabled}
              className="accent-amber-500"
            />
            Show this blueprint on the listing
          </label>
        </div>
      )}
    </div>
  );
}

const inputClass =
  "w-full px-3 py-2 rounded-lg bg-white/[0.03] border border-white/[0.09] text-sm text-white placeholder:text-gray-600 focus:outline-none focus:border-white/25 disabled:opacity-50";

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-[11.5px] text-gray-500 mb-1.5">
        {label}
        {required && <span className="text-red-400"> *</span>}
      </span>
      {children}
    </label>
  );
}

function AccessOption({
  active,
  onClick,
  disabled,
  title,
  description,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`text-left rounded-xl border px-3 py-2.5 transition-all disabled:opacity-50 ${
        active
          ? "border-amber-400/40 bg-amber-500/10"
          : "border-white/[0.08] bg-white/[0.02] hover:border-white/[0.16]"
      }`}
    >
      <span
        className={`block text-[12.5px] font-medium ${active ? "text-amber-200" : "text-gray-300"}`}
      >
        {title}
      </span>
      <span className="block text-[11px] text-gray-500 leading-[1.5] mt-0.5">
        {description}
      </span>
    </button>
  );
}

function IconButton({
  onClick,
  disabled,
  label,
  danger,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className={`w-7 h-7 rounded-lg border border-white/[0.08] bg-white/[0.03] flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
        danger
          ? "text-gray-500 hover:text-red-400 hover:border-red-500/30"
          : "text-gray-500 hover:text-gray-200 hover:border-white/20"
      }`}
    >
      {children}
    </button>
  );
}
