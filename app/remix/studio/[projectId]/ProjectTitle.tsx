"use client";

import { useEffect, useRef, useState } from "react";
import { Pencil } from "lucide-react";

/**
 * The project name in the studio header. Click it to rename: Enter (or
 * clicking away) saves, Escape cancels. (Charles 2026-11-11: "Why can't I
 * name the project in the header".)
 */
export default function ProjectTitle({ title, onRename }: { title: string; onRename: (title: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const save = () => {
    setEditing(false);
    const next = value.trim();
    if (next && next !== title) void onRename(next);
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(title);
          setEditing(true);
        }}
        title="Rename project"
        aria-label={`Rename project: ${title}`}
        className="group flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 -mx-1.5 hover:bg-white/[0.06] transition-colors duration-200"
      >
        <h1 className="min-w-0 text-sm font-medium text-white truncate">{title}</h1>
        <Pencil className="w-3 h-3 flex-shrink-0 text-gray-500 group-hover:text-gray-300" aria-hidden />
      </button>
    );
  }

  return (
    <input
      ref={input}
      value={value}
      maxLength={200}
      aria-label="Project name"
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") save();
        if (e.key === "Escape") setEditing(false);
      }}
      className="min-w-0 w-64 max-w-full h-8 rounded-md border border-white/20 bg-white/[0.06] px-2 text-sm font-medium text-white outline-none focus:border-rose-500"
    />
  );
}
