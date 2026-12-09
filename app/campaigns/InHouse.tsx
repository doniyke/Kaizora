"use client";

// A campaign made in-house by the brand's own team (lib/campaigns/inHouseRules.ts): offering it, who's
// making it, and the upload box the teammate sends each piece with.

import { useState } from "react";
import { Users } from "lucide-react";
import { postJson } from "@/lib/agency/client";
import { supabase } from "@/lib/supabaseClient";
import { inputClass, primaryButtonClass, secondaryButtonClass } from "./ui";

export interface Maker {
  id: string;
  name: string;
  role: string;
}

type Run = (label: string, action: () => Promise<unknown>, done?: string) => Promise<void>;

const ACCEPT: Record<"video" | "image" | "audio", string> = {
  video: "video/*,.mp4,.mov,.m4v,.webm",
  image: "image/*,.jpg,.jpeg,.png,.webp,.heic,.tif,.tiff",
  audio: "audio/*,.mp3,.wav,.m4a,.aac,.flac",
};

function MakerSelect({ makers, value, onChange, personId, label }: { makers: Maker[]; value: string; onChange: (id: string) => void; personId?: string; label: string }) {
  return (
    <select className={`${inputClass} w-auto min-w-44`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {makers.map((maker) => (
        <option key={maker.id} value={maker.id}>
          {maker.id === personId ? `Me (${maker.name})` : `${maker.name} · ${maker.role}`}
        </option>
      ))}
    </select>
  );
}

/** Hand the campaign to a teammate: who, and the button. */
export function HandOff({
  campaignId,
  makers,
  personId,
  reviewing,
  busy,
  run,
  primary = false,
}: {
  campaignId: string;
  makers: Maker[];
  personId?: string;
  /** Still at the brief: handing it over approves the brief as saved. */
  reviewing: boolean;
  busy: string | null;
  run: Run;
  primary?: boolean;
}) {
  const [makerId, setMakerId] = useState(personId && makers.some((m) => m.id === personId) ? personId : makers[0]?.id ?? "");
  const maker = makers.find((m) => m.id === makerId);
  if (makers.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {makers.length > 1 && <MakerSelect makers={makers} value={makerId} onChange={setMakerId} personId={personId} label="Who makes it" />}
      <button
        className={primary ? primaryButtonClass : secondaryButtonClass}
        disabled={busy !== null || !maker}
        onClick={() => {
          const who = maker!.id === personId ? "you" : maker!.name;
          const brief = reviewing ? " This approves the brief as it's saved now." : "";
          if (confirm(`Make this campaign in-house, with ${who} making every piece? Any creator offers are closed.${brief}`)) {
            void run(
              "produce_in_house",
              () => postJson(`/api/campaigns/${campaignId}/actions`, { action: "produce_in_house", maker_id: maker!.id }),
              maker!.id === personId ? "It's yours. Upload each piece below." : `Handed to ${maker!.name}. They have a notification and an email.`,
            );
          }
        }}
      >
        {busy === "produce_in_house" ? "Handing over…" : "Make it in-house"}
      </button>
    </div>
  );
}

/** Who is making an in-house campaign, and changing it. */
export function MakerLine({
  campaignId,
  maker,
  makers,
  personId,
  canEdit,
  busy,
  run,
}: {
  campaignId: string;
  maker: Maker | null;
  makers: Maker[];
  personId?: string;
  canEdit: boolean;
  busy: string | null;
  run: Run;
}) {
  const [changing, setChanging] = useState(false);
  const [next, setNext] = useState(maker?.id ?? makers[0]?.id ?? "");
  const who = maker ? (maker.id === personId ? "You're" : `${maker.name} is`) : "Your team is";
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-black/20 p-3">
      <p className="flex items-start gap-2 text-xs text-gray-300">
        <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden />
        <span>
          {who} making this in-house. Each upload goes to the check agent first, then for approval. Nobody is paid and nothing is
          watermarked.
        </span>
      </p>
      {canEdit && makers.length > 1 && !changing && (
        <button className="text-xs text-gray-400 hover:text-white" onClick={() => setChanging(true)}>
          Hand it to someone else
        </button>
      )}
      {changing && (
        <div className="flex flex-wrap items-center gap-2">
          <MakerSelect makers={makers} value={next} onChange={setNext} personId={personId} label="Who makes it now" />
          <button
            className={primaryButtonClass}
            disabled={busy !== null || next === maker?.id}
            onClick={() =>
              run("assign_maker", async () => {
                await postJson(`/api/campaigns/${campaignId}/actions`, { action: "assign_maker", maker_id: next });
                setChanging(false);
              }, "Handed over. They have a notification.")
            }
          >
            {busy === "assign_maker" ? "Saving…" : "Hand it over"}
          </button>
          <button className={secondaryButtonClass} onClick={() => setChanging(false)}>
            Back
          </button>
        </div>
      )}
    </div>
  );
}

/** The teammate's upload box on a deliverable: a file, a note, send. */
export function InHouseUpload({
  campaignId,
  deliverable,
  hasVersion,
  busy,
  run,
}: {
  campaignId: string;
  deliverable: { id: string; title: string; modality: "video" | "image" | "audio" };
  hasVersion: boolean;
  busy: string | null;
  run: Run;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const [uploading, setUploading] = useState(false);
  const label = `in-house:${deliverable.id}`;

  async function send() {
    if (!file) return;
    setUploading(true);
    await run(
      label,
      async () => {
        const target = await postJson<{ path: string; token: string; bucket: string }>(`/api/campaigns/${campaignId}/in-house`, {
          action: "upload_target",
          deliverable_id: deliverable.id,
          file_name: file.name,
          size_bytes: file.size,
          mime_type: file.type || null,
        });
        const { error } = await supabase.storage.from(target.bucket).uploadToSignedUrl(target.path, target.token, file, { contentType: file.type || undefined });
        if (error) throw new Error(`The upload failed: ${error.message}`);
        await postJson(`/api/campaigns/${campaignId}/in-house`, {
          action: "submit_upload",
          deliverable_id: deliverable.id,
          path: target.path,
          file_name: file.name,
          mime_type: file.type || null,
          note,
        });
        setFile(null);
        setNote("");
      },
      `Sent ${deliverable.title}. The check agent is looking at it.`,
    );
    setUploading(false);
  }

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-white/10 bg-black/20 p-3">
      <p className="text-xs text-gray-400">{hasVersion ? "Upload a new version" : "Upload this piece"}</p>
      <input
        type="file"
        accept={ACCEPT[deliverable.modality]}
        aria-label={`File for ${deliverable.title}`}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        className="max-w-full text-xs text-gray-300 file:mr-3 file:rounded-full file:border-0 file:bg-white/10 file:px-3 file:py-1.5 file:text-xs file:text-white"
      />
      <textarea className={`${inputClass} min-h-14 text-xs`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for whoever reviews it (optional)" />
      {file && (
        <button className={primaryButtonClass} disabled={busy !== null} onClick={send}>
          {uploading ? "Uploading… keep this page open" : `Send ${file.name}`}
        </button>
      )}
    </div>
  );
}
