"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CaretDown, Check, MagnifyingGlass, X } from "phosphor-react";
import {
  categoryLabel,
  searchCategories,
  subcategoryLabel,
  type CategorySearchEntry,
} from "@/lib/marketplaceCategories";

/**
 * Type-to-search category picker for the upload and asset-edit forms.
 *
 * Searches categories and subcategories in one list: picking a subcategory row
 * sets both fields at once, picking a category row sets the category and
 * clears the subcategory. Selection is restricted to the taxonomy — typing
 * filters, it never creates a new value.
 */
export default function CategoryPicker({
  category,
  subcategory,
  onChange,
  invalid,
  disabled,
  triggerClassName = "px-3 py-2 bg-white/[0.03] text-sm",
}: {
  category: string;
  subcategory: string;
  onChange: (next: { category: string; subcategory: string }) => void;
  /** Paints the error border after a failed submit. */
  invalid?: boolean;
  disabled?: boolean;
  /** Field padding/background, so each form keeps its own input styling. */
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => searchCategories(query), [query]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  // Derived rather than stored, so a shrinking result set can't leave the
  // cursor pointing past the end.
  const cursor = Math.min(activeIndex, Math.max(results.length - 1, 0));

  // Scroll the highlighted row into view.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${cursor}"]`,
    );
    node?.scrollIntoView({ block: "nearest" });
  }, [cursor, open]);

  function toggleOpen() {
    if (open) {
      setOpen(false);
      return;
    }
    // Reset the search on the way in, so each open starts from the full tree.
    setQuery("");
    setActiveIndex(0);
    setOpen(true);
  }

  function select(entry: CategorySearchEntry) {
    onChange({
      category: entry.category,
      subcategory: entry.subcategory ?? "",
    });
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex(Math.min(cursor + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex(Math.max(cursor - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const entry = results[cursor];
      if (entry) select(entry);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  }

  const catLabel = categoryLabel(category);
  const subLabel = subcategoryLabel(category, subcategory);
  const hasValue = Boolean(category);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={toggleOpen}
        className={`w-full flex items-center gap-2 border outline-none text-left transition-all disabled:opacity-40 disabled:cursor-not-allowed ${triggerClassName} ${
          invalid
            ? "border-white/[0.08]"
            : "border-white/10 focus:border-white/20"
        }`}
      >
        <span className="flex-1 min-w-0 truncate">
          {hasValue ? (
            <>
              <span className="text-white">{catLabel}</span>
              {subLabel && (
                <>
                  <span className="text-gray-400"> / </span>
                  <span className="text-gray-300">{subLabel}</span>
                </>
              )}
            </>
          ) : (
            <span className="text-gray-500">Search or select a category</span>
          )}
        </span>
        {hasValue && !disabled && (
          <span
            role="button"
            tabIndex={0}
            aria-label="Clear category"
            onClick={(e) => {
              e.stopPropagation();
              onChange({ category: "", subcategory: "" });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onChange({ category: "", subcategory: "" });
              }
            }}
            className="flex-shrink-0 text-gray-400 hover:text-gray-300 transition-colors"
          >
            <X className="w-3 h-3" />
          </span>
        )}
        <CaretDown
          className={`w-3.5 h-3.5 flex-shrink-0 text-gray-500 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1 bg-[#101010] border border-white/[0.12] shadow-2xl shadow-black/60 z-50 overflow-hidden rounded-2xl">
          <div className="p-2 border-b border-white/[0.07]">
            <div className="relative">
              <MagnifyingGlass className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search categories..."
                className="w-full pl-8 pr-2.5 py-1.5 bg-white/[0.04] border border-white/[0.08] text-[12px] text-white placeholder-gray-600 focus:outline-none focus:border-white/20 rounded-lg"
              />
            </div>
          </div>

          <div
            ref={listRef}
            className="max-h-72 overflow-y-auto py-1"
            data-lenis-prevent
          >
            {results.length === 0 && (
              <div className="px-3 py-3 text-[12px] text-gray-400">
                No categories match “{query.trim()}”
              </div>
            )}
            {results.map((entry, i) => {
              const selected =
                entry.kind === "category"
                  ? entry.category === category && !subcategory
                  : entry.category === category &&
                    entry.subcategory === subcategory;
              return (
                <button
                  key={`${entry.category}:${entry.subcategory ?? ""}`}
                  type="button"
                  data-index={i}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => select(entry)}
                  className={`flex items-center justify-between w-full px-3 py-2 text-left transition-colors ${
                    // Only a category that actually has children reads as a
                    // heading; a flat category is an ordinary option.
                    entry.kind === "category" && entry.hasChildren
                      ? "text-[11px] font-semibold uppercase tracking-wider"
                      : entry.kind === "subcategory"
                        ? "text-[12.5px] pl-6"
                        : "text-[12.5px]"
                  } ${
                    selected
                      ? "text-red-300 bg-red-500/[0.07]"
                      : i === cursor
                        ? "text-white bg-white/[0.05]"
                        : "text-gray-400"
                  }`}
                >
                  <span className="truncate">
                    {entry.label}
                    {/* When searching, subcategory rows show their parent. */}
                    {entry.kind === "subcategory" && query.trim() && (
                      <span className="text-gray-400">
                        {" "}
                        · {entry.categoryLabel}
                      </span>
                    )}
                  </span>
                  {selected && <Check className="w-3.5 h-3.5 flex-shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
