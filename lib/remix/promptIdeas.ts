// Ready-made prompts from the references the creator added, so the prompt box
// is never a blank page. Built from the roles the analysis set: free, instant,
// no model call. The creator taps one to fill the box, then edits or generates.
// Pure.

type Ref = { role: string; media_type: string; dna_status: string };

const MAX_IDEAS = 3;

export function promptIdeas(refs: readonly Ref[], output: "image" | "video" | "audio"): string[] {
  const ready = refs.filter((r) => r.dna_status === "ready");
  const has = (role: string) => ready.some((r) => r.role === role);
  const ideas: string[] = [];
  const add = (...lines: string[]) => ideas.push(...lines);

  if (output === "audio") {
    if (has("music")) {
      add(
        "A new song in the same style and tempo as the reference, with a fresh melody",
        "The same track as a stripped-back acoustic version",
        "A high-energy remix of the reference for a short video",
      );
    }
    if (has("voice")) add("A short upbeat song sung in the reference voice");
    return ideas.slice(0, MAX_IDEAS);
  }

  const person = has("character");
  const motion = has("motion");
  const product = has("product");
  const outfit = has("clothing");
  const place = has("environment");
  const style = has("style");
  const video = output === "video";
  const where = place ? "in the place from the reference" : video ? "on a busy city street at golden hour" : "in a bright studio";
  const look = style ? ", in the style of the style reference" : "";

  if (person && motion && video) {
    add(
      "Replace the person in the video with the person from the photo, keeping their face exactly the same and the same movements",
      `The person from the photo does the same moves as in the video, ${where}${look}`,
    );
  }
  if (person && product) {
    add(`The person from the photo holds the product and smiles at the camera, ${where}${look}`);
  }
  if (person && outfit) {
    add(`The person from the photo wearing the outfit, full body, ${video ? "walking towards the camera" : "fashion shoot"}${look}`);
  }
  if (product && !person) {
    add(
      video ? `Slow rotating hero shot of the product ${where}${look}` : `Clean hero shot of the product ${where}${look}`,
      `The product in a lifestyle scene with soft natural light${look}`,
    );
  }
  if (person && !product && !outfit && !(motion && video)) {
    add(
      video ? `The person from the photo walks towards the camera ${where}${look}` : `Portrait of the person from the photo ${where}, same face${look}`,
      video ? "The person from the photo turns and smiles, cinematic close-up" : "The person from the photo as a magazine cover, same face",
    );
  }
  if (outfit && !person) add(`A model wearing the outfit, full body, ${where}${look}`);
  if (motion && !person && video) add(`The same camera move and action as the video, ${where}${look}`);
  if (place && !person && !product) add(video ? "A slow drone shot through the place from the reference" : "The place from the reference at night with neon lights");
  if (style && ideas.length === 0) add(`A new scene${look}`);

  return [...new Set(ideas)].slice(0, MAX_IDEAS);
}
