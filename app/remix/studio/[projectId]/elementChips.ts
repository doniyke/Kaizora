// One chip per element in the prompt bar (Charles 2026-11-15: adding Cleo and JAVO from the library
// showed 9 thumbnails; "I'd show each element as one chip in the prompt bar … Curious what this looks
// like"). The pictures of a named element (its angles and its sheet) fold into one chip with the
// count; anything unnamed (a reference video, a song, a loose photo) keeps its own chip. Pure.

type Ref = { id: string; role: string; media_type?: string | null; dna?: unknown };

export type ElementChip<R extends Ref> = {
  key: string;
  /** The element's name, or null for a single unnamed reference. */
  name: string | null;
  role: string;
  /** Every reference in it (the eye leaves them all out or puts them all back). */
  refs: R[];
  /** The picture on the chip: a photo of the element, its sheet only when there is no photo. */
  cover: R;
};

const nameOf = (r: Ref) => {
  const name = (r.dna as { name?: unknown } | null)?.name;
  return typeof name === "string" && name.trim() ? name.trim() : null;
};
const isSheet = (r: Ref) => (r.dna as { sheet?: unknown } | null)?.sheet === true;

/** The project's references as chips, in the order their first picture appears. */
export function elementChips<R extends Ref>(references: readonly R[]): ElementChip<R>[] {
  const chips: ElementChip<R>[] = [];
  const byElement = new Map<string, ElementChip<R>>();
  for (const r of references) {
    const name = (r.media_type ?? "image") === "image" ? nameOf(r) : null;
    if (!name) {
      chips.push({ key: r.id, name: null, role: r.role, refs: [r], cover: r });
      continue;
    }
    const key = `${r.role}:${name.toLowerCase()}`;
    const chip = byElement.get(key);
    if (chip) {
      chip.refs.push(r);
      if (isSheet(chip.cover) && !isSheet(r)) chip.cover = r;
      continue;
    }
    const created: ElementChip<R> = { key, name, role: r.role, refs: [r], cover: r };
    byElement.set(key, created);
    chips.push(created);
  }
  return chips;
}
