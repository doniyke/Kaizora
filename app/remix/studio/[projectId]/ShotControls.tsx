"use client";

import { useState } from "react";
import {
  CAMERA_ANGLES,
  CAMERA_MOVES,
  LENSES,
  LIGHTING_STYLES,
  SHOT_SIZES,
  composeCamera,
  lightingText,
  type ShotChoice,
  type ShotOption,
} from "@/lib/remix/shotPresets";
import Hint from "./Hint";

type Props = {
  target: "image" | "video";
  /** Writes a change field ("camera" or "lighting"); an empty value clears it. */
  onChange: (key: "camera" | "lighting", value: string) => void;
};

/**
 * Named camera and lighting controls. Each pick writes precise film language
 * into the plan's Camera and Lighting changes (still editable as text there).
 */
export default function ShotControls({ target, onChange }: Props) {
  const [shot, setShot] = useState<ShotChoice>({});
  const [lighting, setLighting] = useState("");

  function pick(key: keyof ShotChoice, id: string) {
    const next = { ...shot, [key]: id || undefined };
    setShot(next);
    onChange("camera", composeCamera(next, target));
  }

  const menu = (label: string, list: readonly ShotOption[], value: string, set: (id: string) => void) => (
    <label className="flex items-center gap-2">
      <span className="w-20 flex-shrink-0 text-[11px] text-gray-400">{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="flex-1 min-w-0 bg-white/[0.05] focus:bg-white/[0.08] rounded-lg text-xs px-2 py-1.5 focus:outline-none"
      >
        <option value="">Any</option>
        {list.map((o) => (
          <option key={o.id} value={o.id}>{o.label}</option>
        ))}
      </select>
    </label>
  );

  return (
    <fieldset className="space-y-1.5">
      <legend className="text-[10px] uppercase tracking-wider text-gray-400 mb-1.5">Shot</legend>
      {target === "video" && menu("Camera move", CAMERA_MOVES, shot.move ?? "", (id) => pick("move", id))}
      {menu("Shot size", SHOT_SIZES, shot.size ?? "", (id) => pick("size", id))}
      {menu("Angle", CAMERA_ANGLES, shot.angle ?? "", (id) => pick("angle", id))}
      {menu("Lens", LENSES, shot.lens ?? "", (id) => pick("lens", id))}
      {menu("Lighting", LIGHTING_STYLES, lighting, (id) => {
        setLighting(id);
        onChange("lighting", lightingText(id));
      })}
      <Hint label="About shot controls">
        Picks fill Camera and Lighting above in film terms; edit the text there if you like.
        {target === "video" ? " One camera move per clip gives the cleanest result." : ""}
      </Hint>
    </fieldset>
  );
}
