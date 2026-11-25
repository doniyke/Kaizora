# AI models

Everything on KAIZORA that calls Google runs on one of three tiers. Code asks for a tier (`AI_MODELS.pro`), never a model. The Gemini and Vertex wrappers turn the tier into the real model at the moment of the call, so a change in admin reaches every feature, including code that set up its model when the file loaded.

| Tier | Used for | Default |
| --- | --- | --- |
| Pro | Decision Layer scoring, marketplace analysis, the brief agent, the marketplace agents | `gemini-3.1-pro-preview` |
| Flash | Agency Library tagging, marketplace image checks | `gemini-3-flash-preview` |
| Flash-Lite | Upload moderation, chat, quick replies | `gemini-3.1-flash-lite` |

Customers who connected their own model aren't affected. Their model is used as they set it, and is never swapped.

## Changing a model

Superadmin → **AI Models**. Enter a model ID and press **Test and save**.

Before saving, the app makes a real call to that model through the same client and API as live traffic, with an image, audio, the usual settings and a JSON reply. If it fails, nothing changes and Google's error is shown. A saved model is live on every server within a minute. To go back, enter the old ID the same way.

The recommended model on each tier is set in code (`suggested` in `lib/ai/modelTiers.ts`), with the date it was last checked against Google's list. Nothing detects new models. When Google releases one, update the suggestion and `SUGGESTIONS_CHECKED`, and add a price row. Admins can type any model ID in the meantime.

The choice is stored in `platform_settings` (`ai_model_pro`, `ai_model_flash`, `ai_model_lite`, in `value_text`), so there's no migration and no deploy. If the settings can't be read, the app keeps the last choice it read, then falls back to the defaults.

`KAIZORA_LIBRARY_FAST_MODEL` and `KAIZORA_LIBRARY_DEEP_MODEL` no longer do anything, so they can come out of the environment. Admin is the one place a model is set.

## Adding a price

Costs come from the one table in `lib/ai/modelPricing.ts`. A model that isn't there still runs, but AI Costs estimates it at Pro rates and the admin page says so. When Google announces a price change, add the new rate with its `from` date, so logged costs stay right on the day it starts.

Costs already logged aren't recalculated. Before this table, Flash-Lite was logged at about double its real price and 3 Flash at the Pro price, so older AI Costs figures run high.

Credit prices that users pay are set separately and don't follow model cost.

## Test plan

1. Superadmin → AI Models shows the three tiers, the current model for each and the API in use.
2. Enter a made-up ID such as `gemini-9-nothing`: the test fails, Google's error shows, "Running now" doesn't change.
3. Choose **Use gemini-4-hydrogen** on Flash and press **Test and save**. Then run an Agency Library upload and check AI Costs shows the new model.
4. Do the same for **gemini-4-carbon** on Pro and run a Decision Layer evaluation on a video. Then try **gemini-4-neon** on the same video and compare the score, the notes and the time it took. Keep whichever reads the clip better. Neon is cheaper ($3 / $15 against Carbon's $4 / $20 from Dec 1). Neon works only on the Gemini API. If the page says the API in use is Vertex, Neon's test fails, and Carbon on Vertex needs a verified enterprise account.
5. Do the same for **gemini-3.5-flash-lite** on Flash-Lite, then upload something and check moderation still decides it. If a scan can't run, the upload now waits for an admin rather than going live.

The Gemini 4 models ignore temperature, top_p and top_k. They answer HTTP 400 to a thinking budget or to thinking level "minimal". The app sends neither; Remix's prompt helper asks Flash for thinking level "low", which they accept.
