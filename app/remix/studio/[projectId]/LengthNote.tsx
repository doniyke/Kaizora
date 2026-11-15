"use client";

// Under a description box: how much room is left, and a clear note when it is too long. The text
// is never cut (Charles 2026-11-15: a pasted product prompt lost its end without a word).

export function LengthNote({ length, max }: { length: number; max: number }) {
  const over = length - max;
  if (over > 0) {
    return (
      <p role="alert" className="text-[12px] text-red-300">
        {over.toLocaleString("en-US")} characters too long: shorten it to {max.toLocaleString("en-US")}.
      </p>
    );
  }
  if (length < max * 0.8) return null;
  return (
    <p className="text-right text-[11px] tabular-nums text-gray-400">
      {length.toLocaleString("en-US")} / {max.toLocaleString("en-US")}
    </p>
  );
}
