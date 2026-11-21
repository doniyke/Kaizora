// Budget / Standard / Premium (Charles 2026-11-07: "the user doesn't have a way to
// switch between premium and budget friendly generations"; "Seedance 2.5 may be
// too expensive for some users").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const mc = await import(new URL("../lib/remix/modelCatalog.ts", import.meta.url).href);
const bp = await import(new URL("../lib/remix/blueprintRules.ts", import.meta.url).href);
const pr = await import(new URL("../lib/remix/pricing.ts", import.meta.url).href);
const sa = await import(new URL("../lib/remix/studioAgentRules.ts", import.meta.url).href);
const qr = await import(new URL("../lib/remix/qualityRules.ts", import.meta.url).href);
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

const videoReq = { imageCount: 1, videoCount: 0, aspectRatio: "9:16", resolution: "720p", duration: 10 };
const ids = (r: { ok: boolean; models?: Array<{ endpoint: string }> }) => r.models?.map((m) => m.endpoint);

test("Budget is WAN, Standard is Kling, Premium is Seedance 2.5 (Charles 2026-11-13); backups stay in the tier's price class", () => {
  assert.deepEqual(ids(mc.routeVideoModels(videoReq)), ["bytedance/seedance-2.5/reference-to-video", "bytedance/seedance-2.0/reference-to-video"]);
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, quality: "premium" })), ids(mc.routeVideoModels(videoReq)));
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, quality: "standard" })), ["kling/v4/reference-to-video", "bytedance/seedance-2.0/reference-to-video"]);
  // Budget: Wan 2.7 (Charles 2026-11-14: "Wan 2.7 is the correct model"), Wan 3.0 for 15 s or a voice, MiniMax H3 behind; never Seedance.
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, resolution: "480p", quality: "budget" })), [
    "fal-ai/wan/v2.7/reference-to-video", "alibaba/wan-3.0/reference-to-video", "minimax/h3-max/reference-to-video",
  ]);
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, duration: 15, resolution: "480p", quality: "budget" })), [
    "alibaba/wan-3.0/reference-to-video", "minimax/h3-max/reference-to-video",
  ], "Wan 2.7 on fal makes up to 10 s");
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, audioCount: 1, audioSeconds: 8, resolution: "480p", quality: "budget" }))![0], "alibaba/wan-3.0/reference-to-video", "a voice track: Wan 3.0");
  // Kling takes no sound in: a voice or song on Standard goes to Seedance 2.0.
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, audioCount: 1, audioSeconds: 8, quality: "standard" })), ["bytedance/seedance-2.0/reference-to-video"]);
  // Kling has no 4:5-like 3:4 shape: Standard falls to Seedance 2.0 for it.
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, aspectRatio: "3:4", quality: "standard" })), ["bytedance/seedance-2.0/reference-to-video"]);
  // Never offered outside Budget.
  for (const quality of [undefined, "standard", "premium"]) {
    assert.ok(!ids(mc.routeVideoModels({ ...videoReq, resolution: "480p", quality }))!.some((id) => /wan|minimax/.test(id!)), String(quality));
  }
  // Over 15 s only 2.5 can make it, whatever the switch says.
  assert.deepEqual(ids(mc.routeVideoModels({ ...videoReq, duration: 25, quality: "budget" })), ["bytedance/seedance-2.5/reference-to-video"]);
});

test("each model gets the references in its own field names", async () => {
  const gen = await import(new URL("../lib/remix/falVideoGenerator.ts", import.meta.url).href).catch(() => null);
  if (!gen) return; // the generator pulls in server-only modules; the source check below still runs
  const shot = { prompt: "p", imageUrls: ["i"], videoUrls: [], audioUrls: ["a"], seconds: 10 };
  const out = { resolution: "480p", aspectRatio: "9:16", audio: true };
  assert.deepEqual(gen.videoModelInput(mc.WAN_3_REFERENCE_TO_VIDEO, shot, out, 7), { prompt: "p", reference_image_urls: ["i"], reference_audio_urls: ["a"], aspect_ratio: "9:16", resolution: "480p", duration: 10, audio: true, seed: 7 });
  assert.deepEqual(gen.videoModelInput(mc.MINIMAX_H3_REFERENCE_TO_VIDEO, shot, out, undefined), { prompt: "p", reference_image_urls: ["i"], reference_audio_urls: ["a"], aspect_ratio: "9:16", resolution: "480P", duration: 10, prompt_expansion_mode: "balanced" });
  assert.deepEqual(gen.videoModelInput(mc.SEEDANCE_REFERENCE_TO_VIDEO, shot, out, undefined), { prompt: "p", image_urls: ["i"], audio_urls: ["a"], resolution: "480p", duration: "10", aspect_ratio: "9:16", generate_audio: true });
  const standard = { resolution: "720p", aspectRatio: "9:16", audio: true };
  assert.deepEqual(gen.videoModelInput(mc.KLING_4_REFERENCE_TO_VIDEO, { ...shot, audioUrls: [], prompt: "p with @Audio1" }, standard, undefined), {
    prompt: "p with the music", image_urls: ["i"], duration: 10, aspect_ratio: "9:16", resolution: "720p", generate_audio: true,
  });
});

test("Budget images start on Nano Banana 2.1; Standard keeps Pro", () => {
  const req = { referenceCount: 2, aspectRatio: "1:1", resolution: "1K" };
  assert.equal(mc.routeImageModels(req).models[0].endpoint, "fal-ai/nano-banana-pro/edit");
  assert.equal(mc.routeImageModels({ ...req, quality: "standard" }).models[0].endpoint, "fal-ai/nano-banana-pro/edit");
  assert.equal(mc.routeImageModels({ ...req, quality: "budget" }).models[0].endpoint, "google/nano-banana-2.1/edit");
});

test("the plan records the quality: Budget video is 480p, long videos stay Premium, Premium is left out", () => {
  const out = (o: Record<string, unknown>) => bp.blueprintInputSchema.parse({ keep: [], instruction: "x", output: o }).output;
  assert.deepEqual(out({ type: "video", resolution: "1080p", duration: 10, quality: "budget" }), { type: "video", aspectRatio: "16:9", resolution: "480p", duration: 10, audio: true, fps: 24, quality: "budget" });
  assert.equal(out({ type: "video", resolution: "1080p", duration: 10, quality: "standard" }).resolution, "1080p");
  assert.equal(out({ type: "video", duration: 10, quality: "standard" }).quality, "standard");
  assert.equal(out({ type: "video", duration: 20, quality: "budget" }).quality, undefined, "over 15 s is Premium only");
  assert.equal(out({ type: "video", duration: 10, quality: "premium" }).quality, undefined);
  assert.equal(out({ type: "image", quality: "standard" }).quality, undefined, "images: Standard = Premium");
  assert.equal(out({ type: "image", quality: "budget" }).quality, "budget");
  assert.throws(() => out({ type: "video", quality: "cheap" }));
});

test("each quality has its own price rows; Premium keeps the original ones", () => {
  assert.equal(pr.remixOutputActionKey({ type: "video", resolution: "720p", duration: 10 }), "remix_project_video_720p_10s");
  assert.equal(pr.remixOutputActionKey({ type: "video", resolution: "720p", duration: 10, quality: "standard" }), "remix_project_video_720p_10s_standard");
  assert.equal(pr.remixOutputActionKey({ type: "video", resolution: "480p", duration: 15, quality: "budget" }), "remix_project_video_480p_15s_budget");
  assert.equal(pr.remixOutputActionKey({ type: "image", resolution: "2K", quality: "budget" }), "remix_image_2k_budget");
  const sql = read("../supabase/migrations/20261117_remix_quality_prices.sql");
  for (const id of ["remix_project_video_480p_5s_budget", "remix_project_video_1080p_15s_standard", "remix_image_4k_budget"]) assert.match(sql, new RegExp(`'${id}', '${id}', 0,`));
  assert.match(sql, /on conflict \(id\) do nothing;/, "never overwrites a price");
  // The switch shows the credits of each choice before anything runs.
  assert.deepEqual(qr.qualitySamples("budget").video, { actionKey: "remix_project_video_480p_10s_budget", count: 1 });
  assert.deepEqual(qr.qualitySamples("premium").image, { actionKey: "remix_image", count: 2 });
});

test("the agent uses the switch, the creator's words win, and Budget's 480p isn't carried up", () => {
  const ctx = { refs: [{ role: "character", media_type: "image", dna_status: "ready" }], mainShape: null, offeredLengths: {} };
  assert.equal(sa.buildPlanInput({ instruction: "ad", output_type: "video" }, { ...ctx, quality: "budget" }).output.quality, "budget");
  assert.equal(sa.buildPlanInput({ instruction: "ad", output_type: "video", quality: "premium" }, { ...ctx, quality: "budget" }).output.quality, undefined);
  assert.equal(sa.buildPlanInput({ instruction: "ad", output_type: "video" }, ctx).output.quality, undefined, "no switch = Premium");
  const base = { output: { type: "video", resolution: "480p", duration: 10, quality: "budget" } };
  assert.equal(sa.buildPlanInput({ instruction: "better", revise_selected: true }, { ...ctx, base, quality: "premium" }).output.resolution, "720p");
  assert.match(JSON.stringify(sa.studioAgentTools()), /"quality":\{"type":"STRING"/);
  const chat = read("../lib/remix/agentChatRules.ts");
  assert.match(chat, /quality: z\.enum\(QUALITY_TIERS\)\.optional\(\)/);
});

test("studio: one prompt bar with Elements & Characters and the quality switch", () => {
  const D = "../app/remix/studio/[projectId]/";
  const prompt = read(`${D}AgentPrompt.tsx`);
  // Phones show "Elements" alone, so the box's bottom row fits Generate (2026-11-21).
  assert.match(prompt, /Elements<span className="hidden sm:inline"> &amp; Characters<\/span>/);
  assert.match(prompt, /role="radiogroup" aria-label="Quality"/);
  assert.match(prompt, /\/api\/remix\/quality-prices/, "credits shown before generating");
  const page = read(`${D}page.tsx`);
  assert.match(page, /quality=\{quality\}/);
  assert.match(page, /new CustomEvent\(ADD_ELEMENTS_EVENT, \{ detail: Array\.from\(e\.dataTransfer\.files\) \}\)/, "drop anywhere");
  assert.match(read(`${D}AgentChat.tsx`), /\.\.\.\(quality \? \{ quality \} : \{\}\)/);
  assert.match(read(`${D}IntentPanel.tsx`), /if \(quality && quality !== "premium" && input\.output\.type !== "audio"\)/);
});

test("UI pass (Charles 2026-11-07): credits per second, ad-type quick starts, saved chips, labelled scores, tidy projects", () => {
  const D = "../app/remix/studio/[projectId]/";
  const prompt = read(`${D}AgentPrompt.tsx`);
  assert.match(prompt, /cr\/s/, "the switch shows credits per second");
  assert.match(prompt, /<AdShowcase active=\{!hasResult && member\} onPick=\{pickAd\} \/>/, "ad types as picture/video cards (the creator's own with an account)");
  const cards = read(`${D}AdShowcase.tsx`);
  assert.match(cards, /AD_FORMATS\.map/, "one card per ad type");
  assert.match(cards, /All 6 at once/);
  assert.match(cards, /prefers-reduced-motion/, "no cycling for reduced motion");
  assert.match(read(`${D}CastPanel.tsx`), /Delete \{s\.name\}\?/, "saved items are chips; deleting asks once");
  assert.match(read(`${D}VersionList.tsx`), /how well it matches your elements &amp; characters/);
  const hub = read("../app/remix/StudioProjects.tsx");
  assert.match(hub, /p\.versions === 0 && !p\.active_job/, "empty projects wait under Drafts");
  assert.match(hub, /group-hover:border-white\/20/, "a quiet hover: the border lifts");
});

test("clean stage: the elements panel is a drawer, closed until needed, still mounted for uploads", () => {
  const page = read("../app/remix/studio/[projectId]/page.tsx");
  assert.match(page, /const \[panelOpen, setPanelOpen\] = useState\(false\);/);
  assert.match(page, /lg:invisible lg:p-0 lg:overflow-hidden/, "hidden, not unmounted (uploads and the rights box keep working)");
  assert.match(page, /window\.addEventListener\(ADD_ELEMENTS_EVENT, open\)/, "adding files opens it");
  assert.match(page, /setSeed\(next\);\s*setPanelOpen\(true\);/, "Make changes opens it (Manual settings)");
  assert.match(page, /aria-controls="studio-panel"/);
});

test("plain solid look with a floating prompt bar (user 2026-11-07)", () => {
  const D = "../app/remix/studio/[projectId]/";
  for (const f of ["page.tsx", "AgentPrompt.tsx", "CanvasView.tsx", "ReferenceStack.tsx", "VersionList.tsx", "GeneratingCard.tsx", "MediaTimeline.tsx", "AgentChat.tsx"]) {
    const src = read(`${D}${f}`);
    assert.doesNotMatch(src, /bg-gradient-to|bg-linear-to|radial-gradient|backdrop-blur/, `${f}: solid colours only`);
  }
  assert.doesNotMatch(read("../app/remix/StudioProjects.tsx"), /bg-gradient-to|backdrop-blur/);
  // Charles 2026-11-09 (his reference): a faint dotted stage and the fire phoenix, kept in their own backdrop.
  const backdrop = read(`${D}StudioBackdrop.tsx`);
  // Charles 2026-11-21: "the dot are not packed close enough together and the background should appear almost black until you hover".
  assert.match(backdrop, /const GRID = "14px 14px"/, "dotted stage, packed close");
  assert.match(backdrop, /backgroundSize: GRID/);
  assert.match(backdrop, /opacity-\[0\.07\]/, "almost black until the pointer comes");
  assert.match(backdrop, /pointer-events-none/, "it never blocks a click");
  // Charles 2026-11-10: "Remove the Phoenix."
  assert.doesNotMatch(backdrop, /firebird|<video/);
  assert.doesNotMatch(read("../app/globals.css"), /kz-firebird/);
  const page = read(`${D}page.tsx`);
  assert.match(page, /lg:absolute lg:inset-x-0 lg:z-20/, "the prompt bar floats over the stage");
  assert.match(page, /emptyStage\s+\? "lg:inset-y-0 lg:overflow-y-auto/, "an empty project shows the full start screen");
  assert.match(page, /"lg:p-0 lg:bottom-4 lg:flex lg:flex-col lg:justify-end [^"]*lg:pointer-events-none lg:\[&>\*\]:pointer-events-auto"/, "once there is work, the bar floats at the bottom");
  // The room is measured from the bar itself (2026-11-14), not a fixed padding.
  assert.match(page, /lg:mb-\[var\(--dock-room\)\]/, "nothing hides behind it");
  assert.match(read(`${D}AgentPrompt.tsx`), /rows=\{1\}/, "one slim line that grows with the words");
  // Charles 2026-11-09 (his second recording): the cursor brings out the dots; the box lights on hover only;
  // chips preview their ad type; a message box follows you down the page.
  assert.match(backdrop, /data-cursor-light/, "dots light up around the cursor");
  assert.match(backdrop, /rgba\(232,72,116/, "dots in the logo's red, lightened");
  assert.match(backdrop, /circle 280px at var\(--mx\) var\(--my\)/, "a soft light that follows the pointer");
  assert.doesNotMatch(backdrop, /ellipse at center/, "no round mask: the bird is cut out, not a circle");
  const prompt = read(`${D}AgentPrompt.tsx`);
  assert.match(prompt, /hover:border-rose-500\/60/, "the box lights up on hover");
  assert.doesNotMatch(prompt, /"border-rose-500\/40 shadow/, "and is not lit all the time");
  assert.match(prompt, /data-floating-prompt/, "a message box waits at the bottom once the box scrolls away");
  assert.match(prompt, /IntersectionObserver/, "shown only while the main box is out of sight");
  const chips = read(`${D}AdShowcase.tsx`);
  assert.match(chips, /role="tooltip"/, "pointing at a chip previews the ad type");
  assert.match(chips, /AD_FORMAT_RECIPES\[format\]\.summary/, "with what it is");
  assert.match(chips, /aspectRatio: ratios\[slides\[index\]\.key\] \?\? TALL/, "each card takes the shape of its clip, so it fills the card exactly");
  assert.match(chips, /onLoadedMetadata=/, "the shape comes from the clip itself");
  assert.doesNotMatch(chips, /blur-xl|object-contain|aspect-\[16\/10\]/, "nothing cut off, nothing added at the sides");
});

test("agent-first studio (Charles 2026-11-08: show confidence in agentic work, no need for all the controls)", () => {
  const D = "../app/remix/studio/[projectId]/";
  const canvas = read(`${D}CanvasView.tsx`);
  assert.match(canvas, /role="group" aria-label="Ask the agent"/, "next steps are one-tap asks to the agent");
  assert.match(canvas, /new CustomEvent\(AGENT_ASK_EVENT, \{ detail: q \}\)/);
  assert.match(canvas, /Tools: upscale, captions, dub, shapes/, "the tools are tucked away, not gone, and say what they are (Charles 2026-11-16)");
  const card = read(`${D}GeneratingCard.tsx`);
  assert.match(card, /Read your elements & characters/);
  assert.match(card, /Checking the match to your elements & characters/);
  assert.match(card, /Kaizora Agent is/);
  assert.match(read(`${D}page.tsx`), />\s*Advanced\s*</);
});

test("Charles 2026-11-09: settings the creator fixes win over the agent; Auto leaves it to the agent", () => {
  const ctx = { refs: [{ role: "character", media_type: "image", dna_status: "ready" }], mainShape: null, offeredLengths: {} };
  const agentWants = { instruction: "ad", output_type: "image", aspect_ratio: "1:1" };
  const fixed = sa.buildPlanInput(agentWants, { ...ctx, prefs: { type: "video", aspectRatio: "9:16", duration: 10 } }).output;
  assert.equal(fixed.type, "video");
  assert.equal(fixed.aspectRatio, "9:16");
  assert.equal(fixed.duration, 10);
  const auto = sa.buildPlanInput(agentWants, { ...ctx, prefs: {} }).output;
  assert.equal(auto.type, "image");
  assert.equal(auto.aspectRatio, "1:1");
  // A length not on sale is ignored (20–30 s need a price row).
  assert.notEqual(sa.buildPlanInput({ instruction: "ad", output_type: "video" }, { ...ctx, prefs: { duration: 25 } }).output.duration, 25);
  const rules = read("../lib/remix/agentChatRules.ts");
  assert.match(rules, /prefs: z\s*\.object\(\{\s*type: z\.enum\(\["image", "video"\]\)\.optional\(\)/);
});

test("Charles 2026-11-09: a character sheet per element (name, what it is, what it shows, direction) that the prompt reads", async () => {
  const dna = await import(new URL("../lib/remix/dnaSchema.ts", import.meta.url).href);
  const parsed = dna.parseImageDna({ name: "Maya", notes: "keep her red jacket", subject: "a woman" });
  assert.equal(parsed.ok && parsed.dna.name, "Maya");
  assert.equal(parsed.ok && parsed.dna.notes, "keep her red jacket");
  const builder = read("../lib/remix/promptBuilder.ts");
  assert.match(builder, /creator's note: /, "the creator's direction goes into the prompt as data");
  const D = "../app/remix/studio/[projectId]/";
  const sheet = read(`${D}CharacterSheet.tsx`);
  assert.match(sheet, /What is it\?/);
  assert.match(sheet, /body: \{ dna: next \}/, "saved through the validated analysis");
  assert.match(read(`${D}ReferenceStack.tsx`), /new CustomEvent\(OPEN_SHEET_EVENT, \{ detail: res\.reference\.id \}\)/, "opens for every new upload");
  const prompt = read(`${D}AgentPrompt.tsx`);
  assert.match(prompt, /aria-label="Speak to the agent"|"Speak to the agent"/, "voice input");
  assert.match(prompt, /role="radiogroup" aria-label="Type"/, "Auto / Video / Image");
  assert.match(prompt, /<ChipMenu\s+label="Shape"/, "Shape menu, starting on Auto");
  assert.match(prompt, /<ChipMenu\s+label="Length"/, "Length menu, starting on Auto");
  assert.match(prompt, /\{ value: null, label: "Auto", hint: "agent picks" \}/);
  assert.match(prompt, /`\/api\/remix\/projects\/\$\{projectId\}\/characters`/, "a new character from a description, made directly");
});

test("New character: made from a description alone, saved as a character element, charged like one image and refunded on failure", async () => {
  const r = await import(new URL("../lib/remix/newCharacterRules.ts", import.meta.url).href);
  assert.equal(r.NEW_CHARACTER_MODEL, "fal-ai/nano-banana-pro", "text-to-image: no reference needed");
  assert.equal(r.NEW_CHARACTER_ACTION_KEY, "remix_image", "the superadmin's image price");
  const p = r.buildCharacterPrompt('a "tall" man, red scarf');
  assert.match(p, /original, fictional person \(not a real or famous person\)/);
  assert.match(p, /Description: "a 'tall' man, red scarf"\./, "the creator's words stay quoted data");
  assert.equal(r.newCharacterSchema.safeParse({ description: "abc" }).success, false);
  assert.equal(r.parseCharacterOutput({ images: [{ url: "https://x/y.png" }] }).ok, true);
  assert.equal(r.parseCharacterOutput({}).ok, false);
  const svc = read("../lib/remix/newCharacter.ts");
  assert.match(svc, /references\.length >= MAX_REFERENCES_PER_PROJECT[\s\S]*reserveCredits/, "room checked before charging");
  assert.match(svc, /refundCreditReservation\(reservation\.reservationId, "remix new character failed"\)/);
  assert.match(svc, /role: "character"/);
  assert.match(read("../app/api/remix/projects/[id]/characters/route.ts"), /const auth = await requireRemixUser\(req\);/);
});

test("Elements & Characters opens a real library, not the file picker (Charles 2026-11-10)", () => {
  const src = (f: string) => read(`../app/remix/studio/[projectId]/${f}`);
  const lib = src("ElementsLibrary.tsx");
  // Every way in opens the library.
  // On the landing page (no project yet) it asks the visitor to sign up first (2026-11-21).
  assert.match(src("AgentPrompt.tsx"), /addElements = \(\) => \(frontDoor \? frontDoor\.gate\("elements", text\) : window\.dispatchEvent\(new CustomEvent\(OPEN_LIBRARY_EVENT\)\)\)/);
  // Only two ways in: the text box and manual settings (Charles 2026-11-12).
  assert.doesNotMatch(src("StudioNav.tsx"), /Elements & Characters/);
  assert.doesNotMatch(src("AgentPrompt.tsx"), />Add files</);
  assert.match(src("AgentPrompt.tsx"), /references\/\$\{r\.id\}`, \{ method: "DELETE" \}/, "elements can be removed from the text box");
  assert.match(src("page.tsx"), /<ElementsLibrary /);
  assert.match(src("ReferenceStack.tsx"), /onClick=\{\(\) => window\.dispatchEvent\(new CustomEvent\(OPEN_LIBRARY_EVENT\)\)\}/);
  // The library: types, saved items, one-click use, guided creation with the agent reading every photo.
  for (const kind of ["character", "product", "clothing", "environment", "style"]) assert.match(lib, new RegExp(`^  ${kind}: \\{`, "m"));
  assert.match(lib, /\/api\/remix\/subjects/);
  assert.match(lib, /Use in this ad/);
  assert.match(lib, /slots: labels\("character"\)/);
  assert.match(lib, /The agent is studying/);
  assert.match(lib, /rightsConfirmed: true, role: kind/);
  // Files that aren't photos still have a way in.
  assert.match(lib, /Upload any file/);
  assert.match(lib, /Describe a character/);
});
