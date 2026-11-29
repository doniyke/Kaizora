"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { accessToken, AgencyRequestError, agencyFetch, postJson } from "@/lib/agency/client";
import { cleanColor, MAX_COLORS, MAX_FONTS, MAX_GUIDELINES } from "@/lib/enterprise/clientRules";
import { dangerButtonClass, inputClass, Notice, primaryButtonClass, secondaryButtonClass } from "../ui";
import { ClientMark } from "./shared";

export interface ClientProfile {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  description: string | null;
  audience: string | null;
  voice: string | null;
  colors: string[];
  fonts: string[];
  guidelines: string | null;
  logo_url: string | null;
}

const labelClass = "block text-[12px] text-gray-400";

/** The client's profile and brand kit, editable; rename, merge and remove at the bottom. */
export function BrandKitEditor({
  client,
  limitedKeys,
  onSaved,
  onClose,
}: {
  client: ClientProfile;
  limitedKeys: number;
  onSaved: () => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState({
    name: client.name,
    industry: client.industry ?? "",
    website: client.website ?? "",
    description: client.description ?? "",
    audience: client.audience ?? "",
    voice: client.voice ?? "",
    guidelines: client.guidelines ?? "",
  });
  const [colors, setColors] = useState<string[]>(client.colors);
  const [colorDraft, setColorDraft] = useState("#");
  const [fonts, setFonts] = useState(client.fonts.join(", "));
  const [logoUrl, setLogoUrl] = useState(client.logo_url);
  const [busy, setBusy] = useState<null | "save" | "logo" | "merge" | "remove">(null);
  const [notice, setNotice] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(null);
  const [mergeInto, setMergeInto] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const field = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value });

  const addColor = () => {
    const color = cleanColor(colorDraft);
    if (!color) return setNotice({ tone: "error", text: "Type a hex color like #1a2b3c, or pick one." });
    if (colors.includes(color)) return setColorDraft("#");
    if (colors.length >= MAX_COLORS) return setNotice({ tone: "error", text: `A brand kit holds up to ${MAX_COLORS} colors.` });
    setColors([...colors, color]);
    setColorDraft("#");
    setNotice(null);
  };

  const body = (merge = false) => ({
    ...form,
    colors,
    fonts: fonts.split(",").map((f) => f.trim()).filter(Boolean),
    ...(merge ? { merge: true } : {}),
  });

  const save = async (event?: FormEvent, merge = false) => {
    event?.preventDefault();
    setBusy(merge ? "merge" : "save");
    setNotice(null);
    try {
      const result = await postJson<{ id: string; result: "updated" | "renamed" | "merged" }>(`/api/agency/clients/${client.id}`, body(merge), "PATCH");
      if (result.result === "merged") {
        router.replace(`/agency/clients/${result.id}`);
        return;
      }
      setMergeInto(null);
      setNotice({ tone: "success", text: result.result === "renamed" ? "Renamed everywhere: files, projects, runs, client links and API key limits." : "Saved." });
      onSaved();
    } catch (err) {
      if (err instanceof AgencyRequestError && err.code === "NAME_TAKEN") setMergeInto(form.name.trim());
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const uploadLogo = async (file: File) => {
    setBusy("logo");
    setNotice(null);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("The logo can be up to 2 MB.");
      const token = await accessToken();
      const response = await fetch(`/api/agency/clients/${client.id}/logo`, {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The logo couldn't be saved.");
      setLogoUrl(data.logo_url ?? null);
      onSaved();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const removeLogo = async () => {
    setBusy("logo");
    try {
      await agencyFetch(`/api/agency/clients/${client.id}/logo`, { method: "DELETE" });
      setLogoUrl(null);
      onSaved();
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    setNotice(null);
    try {
      await agencyFetch(`/api/agency/clients/${client.id}`, { method: "DELETE" });
      router.replace("/agency/clients");
    } catch (err) {
      setNotice({ tone: "error", text: (err as Error).message });
      setBusy(null);
      setConfirmRemove(false);
    }
  };

  return (
    <form onSubmit={(e) => save(e)} className="space-y-5">
      <div className="flex flex-wrap items-center gap-4">
        <ClientMark name={form.name || client.name} logoUrl={logoUrl} color={colors[0]} size={64} />
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])}
          />
          <button type="button" onClick={() => fileInput.current?.click()} disabled={busy !== null} className={secondaryButtonClass}>
            {busy === "logo" ? "Saving…" : logoUrl ? "Replace logo" : "Upload logo"}
          </button>
          {logoUrl && (
            <button type="button" onClick={removeLogo} disabled={busy !== null} className={secondaryButtonClass}>
              Remove logo
            </button>
          )}
        </div>
        <p className="w-full text-[12px] text-gray-400">PNG, JPEG or WebP up to 2 MB. It is resized to 512 px and stored privately.</p>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass}>
          Name
          <input required maxLength={80} value={form.name} onChange={field("name")} className={`${inputClass} mt-1`} />
        </label>
        <label className={labelClass}>
          Industry
          <input maxLength={80} value={form.industry} onChange={field("industry")} className={`${inputClass} mt-1`} />
        </label>
        <label className={labelClass}>
          Website
          <input maxLength={300} value={form.website} onChange={field("website")} className={`${inputClass} mt-1`} placeholder="acme.com" />
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className={labelClass}>
          About the brand
          <textarea rows={3} maxLength={1500} value={form.description} onChange={field("description")} className={`${inputClass} mt-1 resize-y`} placeholder="What they sell and who they are" />
        </label>
        <label className={labelClass}>
          Audience
          <textarea rows={3} maxLength={800} value={form.audience} onChange={field("audience")} className={`${inputClass} mt-1 resize-y`} placeholder="Who the work is for" />
        </label>
        <label className={labelClass}>
          Voice
          <textarea rows={3} maxLength={800} value={form.voice} onChange={field("voice")} className={`${inputClass} mt-1 resize-y`} placeholder="Tone, words to use and avoid" />
        </label>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <fieldset>
          <legend className={labelClass}>Brand colors (the first is the main one)</legend>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {colors.map((color, index) => (
              <span key={color} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 py-1 pl-1 pr-2 text-[12px] text-gray-200">
                <span className="h-5 w-5 rounded-full border border-white/15" style={{ background: color }} aria-hidden />
                {color}
                {index > 0 && (
                  <button type="button" className="text-gray-400 hover:text-white" onClick={() => setColors([color, ...colors.filter((c) => c !== color)])} title="Make it the main color" aria-label={`Make ${color} the main color`}>
                    ↑
                  </button>
                )}
                <button type="button" className="text-gray-400 hover:text-white" onClick={() => setColors(colors.filter((c) => c !== color))} aria-label={`Remove ${color}`}>
                  ×
                </button>
              </span>
            ))}
          </div>
          {colors.length < MAX_COLORS && (
            <div className="mt-2 flex items-center gap-2">
              <input
                type="color"
                value={cleanColor(colorDraft) ?? "#000000"}
                onChange={(e) => setColorDraft(e.target.value)}
                className="h-10 w-12 cursor-pointer rounded-lg border border-white/10 bg-transparent"
                aria-label="Pick a color"
              />
              <input
                value={colorDraft}
                onChange={(e) => setColorDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addColor();
                  }
                }}
                className={`${inputClass} w-32`}
                aria-label="Hex color"
                maxLength={7}
              />
              <button type="button" onClick={addColor} className={secondaryButtonClass}>
                Add color
              </button>
            </div>
          )}
        </fieldset>
        <label className={labelClass}>
          Brand fonts (up to {MAX_FONTS}, separated by commas)
          <input value={fonts} onChange={(e) => setFonts(e.target.value)} className={`${inputClass} mt-1`} placeholder="e.g. Inter, Playfair Display" />
        </label>
      </div>

      <label className={labelClass}>
        Guidelines: what must and must never appear
        <textarea
          rows={5}
          maxLength={MAX_GUIDELINES}
          value={form.guidelines}
          onChange={field("guidelines")}
          className={`${inputClass} mt-1 resize-y`}
          placeholder={"e.g. Logo always bottom-right on a clear background.\nNever show competitor products or alcohol.\nCaptions in sentence case."}
        />
        <span className="mt-1 block text-right">
          {form.guidelines.length.toLocaleString("en-US")} / {MAX_GUIDELINES.toLocaleString("en-US")}
        </span>
      </label>
      <p className="text-[12px] text-gray-400">
        The Remix Studio agent and Enhance follow this kit on every project filed under this client, and the Campaigns brief
        agent writes briefs to it.
      </p>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {mergeInto && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[13px] text-gray-300">
          <span className="min-w-0 flex-1">
            Merge &quot;{client.name}&quot; into &quot;{mergeInto}&quot;? Its files, Studio projects, Decision Layer runs, client links,
            campaigns and API key limits move to &quot;{mergeInto}&quot;, and &quot;{client.name}&quot; goes.
          </span>
          <button type="button" onClick={() => save(undefined, true)} disabled={busy !== null} className={primaryButtonClass}>
            {busy === "merge" ? "Merging…" : "Merge"}
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy !== null || !form.name.trim()} className={primaryButtonClass}>
          {busy === "save" ? "Saving…" : "Save brand kit"}
        </button>
        <button type="button" onClick={onClose} className={secondaryButtonClass}>
          Close
        </button>
      </div>

      <div className="rounded-xl border border-white/[0.06] p-4">
        <p className="text-[13px] font-medium text-white">Remove this client</p>
        <p className="mt-1 text-[12px] text-gray-400">
          Nothing is deleted: its files, Studio projects, Decision Layer runs and client links stay, filed under no client.
          {limitedKeys > 0 && ` ${limitedKeys} API ${limitedKeys === 1 ? "key is" : "keys are"} limited to this client, so revoke or change ${limitedKeys === 1 ? "it" : "them"} first.`}
        </p>
        {confirmRemove ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={remove} disabled={busy !== null} className={dangerButtonClass}>
              {busy === "remove" ? "Removing…" : `Yes, remove ${client.name}`}
            </button>
            <button type="button" onClick={() => setConfirmRemove(false)} className={secondaryButtonClass}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmRemove(true)} disabled={busy !== null} className={`${dangerButtonClass} mt-3`}>
            Remove client
          </button>
        )}
      </div>
    </form>
  );
}
