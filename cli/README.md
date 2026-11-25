# kaizora CLI

Command line for Kaizora Remix Studio, for any Kaizora account with an API key. Every command is one call to your Kaizora site's MCP endpoint (`/api/mcp`). Kaizora checks your key's permissions, rights, prices and rate limits on the server; the CLI has no rules of its own.

Requires Node 18 or newer. No other dependencies. It works on Windows, macOS and Linux.

## Install

From npm:

```bash
npm install -g kaizora
```

Or straight from Kaizora (the same package): `npm install -g https://kaizora.ai/cli/kaizora.tgz`. The download link is also in Kaizora → MCP & CLI (in the side panel).

Working on Kaizora itself: `npm install -g ./cli` from this repository, or `node cli/kaizora.mjs --help` without installing.

## Set up your key

Create a key in Kaizora → MCP & CLI (in the side panel). Tick the permissions you need:

- `remix:read`: list projects, check status, get results, see credits.
- `remix:write`: create projects, add files, plan and start remixes.
- `library:read`: `assets search` (Agency and Enterprise accounts, which have the asset library).

```bash
kaizora auth
```

It uses https://kaizora.ai unless you give another site, for example `kaizora auth --url https://staging.kaizora.ai`.

`kaizora auth` asks for the key without showing it and checks that it works. It then saves the key in a file only your user can read:

- `~/.config/kaizora/config.json`
- or `%APPDATA%\kaizora\config.json` on Windows

Never put the key in a command line or in source code. For scripts and CI, set `KAIZORA_API_KEY` (and `KAIZORA_URL` for a site other than kaizora.ai) instead; they override the saved file. `kaizora auth status` shows which key is in use, masked (`kz_live_…1234`). `kaizora auth logout` deletes the saved key.

## A remix, start to finish

```bash
kaizora remix new --title "Spring campaign"            # add --client "Acme" if your key is limited to several clients
kaizora remix add <project> model.jpg --rights-confirmed --role character
kaizora remix analyze <project> <reference>
kaizora remix submit <project> --plan plan.json
kaizora remix status <job> --wait
kaizora remix result <project> <version> --download result.png
```

Each step:

- **`remix add`**: `--rights-confirmed` means you own the file or have the rights, plus any consent from the people in it, to use it. A voice recording also needs `--voice-consent self` or `--voice-consent written_consent`.
- **`remix submit`**: shows the plan's conflicts, limitations and **maximum price, including automatic retries**. It then asks `Reserve up to N credits? [y/N]`. Nothing is charged unless you answer `y`. Unused retry credits and failed jobs are refunded.
- **Running the same submit again** (same project and same plan file content) returns the job already started; you are not charged twice. To run the same plan again on purpose, add `--new-run` (charged again).

Example `plan.json` (the same fields as the studio):

```json
{
  "keep": ["character_identity", "face", "hair", "clothing"],
  "change": { "location": "a rooftop at sunset" },
  "instruction": "Keep the same person and outfit for a spring ad.",
  "output": { "type": "image", "aspectRatio": "4:5", "resolution": "1K" }
}
```

To use a file from your agency library instead of uploading one, find its id with `kaizora assets search <text>`, then run `kaizora remix add-library <project> <library-file-id> --rights-confirmed`. The library's own rights warnings (for example a recognizable person or a third-party logo) are printed; check them before you continue.

To revise a result, run `kaizora remix revise <project> <version> --changes changes.json`. Only the fields you give change, and it asks before spending credits the same way.

## Stems, upscaling and your saved cast

- `kaizora remix stems <project> <version>`: splits an audio result into vocals, drums, bass and other. Add `--six` for guitar and piano too, or `--reference` when the id is an audio reference rather than a result.
- `kaizora remix upscale <project> <version> --factor 2`: upscales an image. For a video, use `--level standard|premium --to 1080p|4k`.

Both show the price and ask before spending. A result already split or upscaled costs nothing again.

## Captions, voice, sounds, dubbing and narration

- `kaizora remix captions <project> <version>`: captions for a video result (SRT, VTT and a burned-in copy). `--language es` sets the spoken language; `--no-burn` skips the burned-in copy.
- `kaizora remix clean-voice <project> <version>`: removes background noise, music and room sound from a voice. Add `--reference` for an uploaded track.
- `kaizora remix separate <project> <version> --sound "dog barking"`: gives you that sound alone and the track without it.
- `kaizora remix dub <project> <version> --language es --consent`: dubs the speech into another language in a copy of the voice. `--consent` means it is your voice or you have the speaker's permission; it is recorded with the dub. Lips are not re-synced.
- `kaizora remix narrate <project> --script script.txt --voice Aria`: reads the script with an AI stock voice and adds it to the project. Your own voice can't be used.

Each shows the price and asks before spending; refunded if it fails.

## Deliverables and project housekeeping (free)

- `kaizora remix crop <project> <version> --ratio 9:16`: a social size crop of a result (16:9, 9:16, 1:1 or 4:5). It is a crop, not a new generation.
- `kaizora remix stills <project> <version>`: the thumbnail, poster and keyframes, extracted from the result.
- `kaizora remix deliverables <project> <version>`: what has been made so far (`--show-url` for the private links).
- `kaizora remix save <project> <version>`: saves the result privately to your Library with its lineage and licensing. It never lists or publishes it.
- `kaizora remix reorder <project> <reference>...`: every reference id once, most important first.
- `kaizora remix remove-ref <project> <reference>`: takes a reference out of the project.
- `kaizora remix set-ref <project> <reference> --role product`: changes a reference's role. `--dna corrected.json` corrects its analysis (checked like the AI's own); `--voice-consent self|written_consent` records voice consent.
- `kaizora remix rename <project> <version> --label "Final cut"`: names a result (`--label ""` clears it).
- `kaizora cast angles <saved-id> <project> <reference>...`: adds more photos to a saved character or product; `kaizora cast delete <saved-id>` deletes one (projects it was added to keep working).

To reuse a person or product:

1. Save it once: `kaizora cast save <project> <reference>... --name "Maya"`.
2. List your saved ones: `kaizora cast list`.
3. Add one to any project: `kaizora cast add <project> <saved-id>`.

## For scripts

- **`--json`**: machine-readable output on stdout. Messages go to stderr.
- **`--yes`**: skips the credit question. Only use it when the estimate is approved in advance. Without `--yes`, a script that isn't in a terminal stops instead of spending.
- **`--timeout S`**: how long to wait for each request (default 60 seconds).
- **Private result links** are hidden unless you add `--show-url`.

Exit codes:

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | Unexpected error |
| 2 | Wrong command or arguments |
| 3 | No key, invalid key, or missing permission |
| 4 | Refused by Kaizora (rights, conflicts, credits, not found) |
| 5 | You answered no; nothing was charged |
| 6 | Unreachable, timed out or rate-limited; safe to retry later |

## Limits

Per key, per minute: 120 reads, 20 actions, and 10 paid starts. Uploads can be up to 20MB for images and audio, and 50MB for video.
