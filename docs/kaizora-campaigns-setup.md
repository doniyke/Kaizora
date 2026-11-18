# KAIZORA Campaigns — Setup

What it is, how to switch it on in an environment, and how to test it.

## What's in it

A brand's (or an agency's client's) campaign from brief to posted content. The
brand approves three things — the brief, the creator, the final cut — and
agents do the rest.

| Step | Who | Where |
|---|---|---|
| Brand and client profiles | Brand | `/campaigns/brands` |
| Campaign: goal, deliverables, niches, budget, due date, rights, autopilot | Brand | `/campaigns/new` |
| Brief agent drafts the brief; brand edits and approves | Agent → brand | `/campaigns/<id>` |
| Matching agent shortlists 3 creators (fit, budget, track record, brand reviews); the brand's and each creator's agents agree a price | Agents | `/campaigns/<id>` |
| Brand picks and pays (or picks, the creator confirms, then pays) | Brand, creator | `/campaigns/<id>`, `/creator/briefs` |
| Creator delivers (upload, or something made on KAIZORA incl. Remix Studio) | Creator | `/creator/jobs/<id>` |
| Check agent: format checks + watermarked preview; on autopilot sends unusable files back | Agent | — |
| Brand reviews: approve or ask for changes | Brand | `/campaigns/<id>` |
| Delivery agent: pays the creator, unlocks originals, records rights, files in the agency library | Agent | — |
| Storefront agent: non-exclusive work without the brand in it → a draft listing for the creator | Agent → creator | `/creator/jobs/<id>` |
| Posting agent: posts on schedule through connected accounts, or reminds the brand to post | Agent | `/campaigns/<id>`, `/campaigns/social` |
| Brand rates the creator (verified hire, once per campaign); the creator can reply | Brand, creator | `/campaigns/<id>`, `/creator/jobs/<id>` |
| Creator profile: track record, level, reviews, brands worked with | Anyone signed in | `/campaigns/creators/<id>` |
| Find creators: search the creator network, keep "My creators", invite a creator to a campaign | Brand | `/campaigns/creators` |
| Creator campaign profile and the card brands see | Creator | `/creator/briefs/profile` |

Creators keep their account. The creator dashboard gains **Briefs** and
**Jobs**; campaign payments show in **Earnings**. The navbar gains
**Campaigns**.

Who it's for: brands (self-serve, any signed-in account), agencies and studios
(one brand profile per client; with Agency Library access, deliveries are filed
in the library under Client › Campaign, private), and enterprise brands (their
own model connection, if any, is used for the brief, matching copy and
captions).

## Decisions taken (change them here if Charles decides otherwise)

- **When the brand is charged:** when it hires — the agreed price, to
  KAIZORA's Stripe account. The creator is paid (Stripe Connect transfer) when
  the brand approves the final cut. If the creator
  withdraws, or the brand cancels, before anything is delivered: full refund.
- **KAIZORA's fee:** comes out of the creator's side, like a marketplace sale:
  the brand pays only the agreed price and the creator receives it less the
  fee. One fee for campaigns and marketplace sales, set in Superadmin →
  Platform Fee (`platform_fee_percent`). Each quote keeps the fee from when it
  was made.
- **Rights terms:** usage (organic / organic + paid ads / all media), term
  (3, 6, 12 months or perpetual), territory (worldwide, US, EU, UK),
  exclusivity (non-exclusive / exclusive). Each multiplies the creator's rate
  (`lib/campaigns/catalog.ts`): paid ×1.3, all media ×1.6, 6 months ×1.1,
  12 ×1.25, perpetual ×1.6, exclusive ×1.3; a due date tighter than the
  creator's turnaround ×1.25.
- **Platforms first:** Instagram (Reels, Stories, feed photos), TikTok
  (video) and YouTube (videos, Shorts). Anything else, or a platform not yet
  approved, is "post it yourself" with a reminder.
- **Prices are code, not model output.** The creator's agent never agrees below
  their own floor (rate × multipliers × (1 − flexibility), or their minimum);
  the brand's agent never above the budget, and offers the
  creator's full price when the budget covers it. The model only writes the
  messages, and a message that states a wrong amount is replaced.
- **The Remix Studio is unchanged.** Creators open it from a job and deliver
  the result with "Use something I made on KAIZORA". Remixes of another
  creator's asset can't be delivered.

## Creator reviews and track record

What a brand can trust about a creator before hiring them, from two kinds of
evidence kept apart (`lib/campaigns/reputation.ts`):

- **Measured by KAIZORA** on paid, delivered campaigns: campaigns delivered,
  on time (by the end of the due date, UTC), and deliverables approved first
  time (the brand never asked for changes; files the check agent sent back
  for the wrong format don't count against it).
- **Rated by brands**: when a campaign is delivered, the brand that paid for
  it can review the creator once: overall, quality of the work,
  communication, followed the brief (1–5 stars each), would hire again
  (yes/no), and a comment. It can change the review for 14 days. The creator
  can reply once, in public. Agents never write reviews, on autopilot or not.
  Every review shows "Verified hire" and what KAIZORA measured on that job.
- **Brands named only with permission**: the review form's "Show <brand> on
  <creator>'s profile" (on by default, untick for confidential client work)
  decides whether the brand appears under "Brands they've worked with".
- **Levels**, worked out from the above, never bought or self-declared:
  New (nothing delivered) → Rising (1+ delivered) → Proven (5+ delivered, 85%+
  on time, 4.5+ stars from 3+ reviews) → Top rated (15+ delivered, 95%+ on
  time, 4.8+ stars from 10+ reviews, 90%+ would hire again). The rules are
  shown on every profile and to the creator with what the next level takes.
- **Matching uses it**: out of 100, niche 25, platform 20, budget 20, track
  record 20, portfolio 10, timing 5. Track record = 6 + 7 × delivery (60% on
  time, 40% approved first time) + 7 × reviews. Reviews are weighted toward
  4 stars until a creator has several (one 5-star review doesn't outrank forty
  4.8s); 3 stars or fewer earns nothing, 5 earns it all. Someone with nothing
  delivered gets 8 of 20 — a fair start, below a solid record. Ties go to the
  lower price, then the better reviews.

Where it shows: stars, level and record on every shortlist card; the full
profile at `/campaigns/creators/<id>` (record, star breakdown, every review
and reply, brands, portfolio, the level rules); the review form on the
brand's campaign page once delivered; the review and reply box on the
creator's job page; "Your record" on the creator's campaign profile. The
creator's record on `creator_campaign_profiles` is rebuilt from the campaigns
and reviews by `refresh_creator_reputation()` on every delivery and review.

## Choosing your own creators

Charles asked on 2026-11-17 and approved on 2026-11-18. The rules are in
`lib/campaigns/directoryRules.ts` and `lib/campaigns/matching.ts`.

- **Find creators** (`/campaigns/creators`) lists every creator open to briefs.
  - Filters: name or headline, niche, platform, what they make, budget per
    piece, level (and up), brand rating, and turnaround. Sorts: best for you,
    highest rated, most campaigns, fastest.
  - The budget filter checks whether the creator's full price for one piece
    fits, with the usual rights. The page never shows a rate, and never uses
    the lowest price the creator's agent may agree.
- **My creators** is the account's own team, at most 200, each with a private
  note. Add or remove creators from the directory or their profile. It's one
  team per account, so an agency shares it across its clients.
- **Worked with you.** A creator gets this when their campaign for this account
  was delivered (every piece approved), and the brand's latest review of them
  is 4+ stars with "would hire again", or there's no review. A later bad review
  takes it away.
- **Inviting a creator** works from the directory, their profile, or "Start a
  new campaign with…".
  - Before the brief is approved, the invite waits; it shows under Details on
    the campaign page. When matching starts, the creator goes on the shortlist
    first, even over the budget: the brand sees their lowest price and can meet
    it.
  - After the brief is approved (and before anyone is picked), the agents
    agree a price at once and the creator joins the shortlist, to hire or pick
    as usual. The creator hears when they're picked, as with any shortlist.
  - A creator who can't be priced (they don't make that format, or stopped
    taking briefs) is reported in the campaign's activity.
- **Shortlist from** is set on the new-campaign form and in the campaign's
  Details until someone is picked:
  - *Every creator* (default): the best fit, with your creators and creators
    you worked with first.
  - *My creators first*: only your team while any of them fits; once none is
    left, every creator.
  - *Only my creators*: nobody else is shortlisted.
- Invited creators always come before the rest, whatever the setting.
  Shortlist cards say why a creator is there ("You invited them", "One of your
  creators", "You approved their work on…").

## Agent guidelines and memory

Agents get their direction from a Markdown file and learn from a table. The brief agent is the first one on both; the matching, pricing, check and posting agents still run from their code.

**Guidelines.** `agents/campaigns/brief.md` is sent with every brief. Edit it to change how briefs are written; it applies from the next deploy. The limits that must hold whatever the file says (never inventing prices, offers, links, claims or product facts) and the reply format stay in `lib/campaigns/brief.ts`. If the file is missing the job fails and the brand gets the usual blank brief to fill in, and `npm test` catches a missing file before it ships. See `agents/README.md`.

**Memory.** `agent_memory` has one row per action:

1. When the brief agent finishes a draft, it saves the draft with no outcome yet.
2. When the brand approves, the draft is compared with the approved brief, and the row gets an outcome and a lesson: `approved` (as written) or `edited` (with what changed, before and after).
3. When the brand asks for a redraft, it can say what should change. The row is settled as `rejected` with that note. The new draft gets the note and the previous draft as direct instructions, and the note stays in the lesson for later briefs.
4. Before each brief, the agent reads the 6 newest lessons for the same account and brand. The timeline says when it did ("Drafted the brief, learning from 3 earlier drafts for this brand").

Lessons are built by code from the brand's own changes, with no extra model call. They never cross brands, so an agency's clients stay apart, and they go when the campaign, brand or account is deleted. The prompt treats lessons as style only and tells the agent not to carry a product, offer, price, date, link or claim from them into a new brief. A redraft note is different: it counts as something the brand told the agent, for that campaign.

## Made in the Remix Studio

Campaigns use the Remix Studio's one door for automated requests,
`receiveRemixRequest()` in `lib/remix/intake.ts` (the same code behind
`POST /api/remix/intake`). A campaign sends it the person's own assets, what the
deliverable has to be (type, shape, length) and an instruction built from the
brief. The studio agent reads the files, plans, prices, and starts by itself
within the spend limit. Everything after that is the studio's: rights checks,
credits, retries, refunds of failed jobs, and the project in the person's own
studio. Campaigns only follow it (`campaign_remix_runs`) and pass the result on.

Two ways to use it (Charles, 2026-11-08):

- **A creator's agent.** On a job, each deliverable has "Have the agent make it
  from my files": pick up to 6 of your own assets, edit the request, set what
  the agent may spend by itself (the studio's choices: 0, 100, 250, 500 or
  1,000 credits). When it's done, it's saved to the creator's vault and sent to
  the brand like anything else made on KAIZORA, or held for the creator to look
  at first. It runs on the creator's own Remix credits.
- **No creator.** Before a creator is asked, the brand can choose "Make it with
  my agent". The campaign goes straight to production with no hire and no
  payment. The brand's own Remix Studio agent makes each deliverable from the
  brand's own assets, on the brand's Remix credits. Every result goes through
  the check agent, then to the brand to approve. "Ask for changes" sends the
  notes back to the agent with that version selected, and it makes a new one.
  Approving the last one unlocks the originals, files them in the library
  (agency accounts), and schedules posts on autopilot. There is no creator
  review, no payout and no storefront draft. The rights record has no end date.

Above the spend limit (or the balance), the agent prices it and waits: the page
links to the project in the Remix Studio, where the price is approved, and the
result comes back to the campaign by itself. The scheduler follows open runs
every minute, so work arrives even when nobody has the page open.

The agent makes photos and video clips up to 15 seconds (longer once the
superadmin prices 20–30 s clips). Audio deliverables and formats longer than
that (a YouTube video needs 30 s or more) stay with creators; "Make it with my
agent" says which piece is in the way.

## How the work runs

The agents run on the agency library's job queue (`library_jobs`) and worker —
the same every-minute `run-library-worker` edge function. Nothing new to
schedule.

```
campaign_brief → (brand approves) → campaign_match → (brand hires + pays)
  → campaign_preview per delivery → (brand approves all) → campaign_release
  → campaign_storefront (non-exclusive) · campaign_post (at its time)
```

Every scheduled run also sweeps: expires picks the creator didn't answer in 48
hours, retries payouts waiting for a payout account, sends due-date reminders,
reminds brands about manual posts, retries matching daily when nobody fit,
restarts a stalled release, and follows work the Remix Studio agent is making.

## Switching it on (per environment)

1. **Database.** In the SQL editor, after the agency library migrations, run
   `supabase/migrations/20261024_kaizora_campaigns.sql` (idempotent). It adds
   the campaign tables, the `campaign-deliveries` private bucket, and the
   campaign job kinds on `library_jobs`.
2. **Worker.** Already scheduled for the agency library (see
   `docs/enterprise-agency-setup.md`, step 4). If it isn't, campaign agents only
   run when someone acts in the app.
3. **Stripe.** The webhook already receives `payment_intent.succeeded`; campaign
   payments are routed by `metadata.kind = campaign_payment`. Payouts use the
   creator's existing Connect account (Creator settings → Payouts).
4. **Storage limit.** Deliveries can be up to 5 GB; the project's global upload
   limit applies.
5. **Reviews.** Run `supabase/migrations/20261103_campaign_creator_reviews.sql`
   (idempotent) after the campaigns migration. It adds `campaign_reviews`, the
   track-record and review columns on `creator_campaign_profiles` (and the
   profile's "About you"), and `refresh_creator_reputation()`, then rebuilds
   every creator's record. Until it runs, saving a campaign profile fails.
6. **Agent memory.** Run `supabase/migrations/20261106_agent_memory.sql`
   (idempotent). Until it's run, the brief agent still reads its guidelines but
   doesn't learn: nothing breaks.
7. **Remix Studio agent.** Run `supabase/migrations/20261118_campaign_remix_runs.sql`
   (idempotent) after the campaigns and Remix Studio migrations. It adds
   `campaigns.production` and `campaign_remix_runs`. Until it's run, the pages
   don't offer the agent and nothing else changes. The Remix Studio itself must
   be set up (its worker, `docs/remix-studio-client-handoff.md`), or jobs stay
   queued. To remove it again: revert the code (that alone switches it off),
   then, only if it should go for good, run
   `supabase/rollbacks/20261118_campaign_remix_runs_rollback.sql`. It refuses
   while an agent-made campaign is still open.
8. **Your own creators.** Run `supabase/migrations/20261125_campaign_creator_network.sql`
   (idempotent) after the campaigns migration. It adds `campaign_team_members`,
   `campaigns.creator_pool` and `campaigns.invited_creator_ids`. Until it's run,
   matching works as before. Find creators still lists creators, and an
   invite after the brief is approved still works. Saving a team member, an
   invite before the brief is approved, or a "Shortlist from" other than
   Every creator fails. Rollback:
   `supabase/rollbacks/20261125_campaign_creator_network_rollback.sql`.
9. **Social posting (optional). Set the keys below. A platform without keys
   shows "Not switched on yet" and its posts become reminders.

### Instagram (Instagram API with Instagram Login)

1. Meta for Developers → create an app (Business) → add the **Instagram** product
   → "API setup with Instagram login".
2. Redirect URI: `{NEXT_PUBLIC_APP_URL}/api/social/instagram/callback`.
3. Permissions: `instagram_business_basic`, `instagram_business_content_publish`.
   Submit them for App Review (Advanced Access) before anyone outside the app's
   roles can connect.
4. Set `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET` (the Instagram app's, shown
   under Instagram → API setup). Optional `META_GRAPH_VERSION` (default `v23.0`).
5. Accounts must be Instagram professional accounts (business or creator).

### TikTok (Content Posting API)

1. TikTok for Developers → create an app → add **Login Kit** and **Content
   Posting API** (Direct Post).
2. Redirect URI: `{NEXT_PUBLIC_APP_URL}/api/social/tiktok/callback`.
3. Scopes: `user.info.basic`, `video.publish`.
4. Set `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`.
5. Until TikTok audits the app, posts are private ("only me"); the brand is told
   on the post. Submit the audit to post publicly.

### YouTube (Data API v3)

1. Google Cloud (Drive's project is fine) → enable **YouTube Data API v3**.
2. OAuth consent screen: add scopes `youtube.upload`, `youtube.readonly`.
3. Credentials → OAuth client (Web) → redirect URI
   `{NEXT_PUBLIC_APP_URL}/api/social/youtube/callback`.
4. Set `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`.
5. Until Google verifies the app (the `youtube.upload` audit), uploads stay
   private; the brand is told on the post.

## Staging test plan

Use two accounts: **Brand** and **Creator** (the creator with Stripe payouts
set up in test mode).

1. Creator → `/creator/briefs/profile`: niches (e.g. Skincare), Instagram +
   TikTok, short video rate $300, flexibility 10%, "Let my agent accept" on,
   open to briefs → the card preview fills in.
2. Brand → `/campaigns/new`: new brand, 2 Instagram Reels + 1 TikTok, niche
   Skincare, budget $1,500, due in 3 weeks, autopilot on → the brief agent
   drafts within a minute or two; edit a field, approve.
3. Matching: the creator appears with a price and "How the price was agreed"
   shows both agents' messages; amounts match the creator's rates × rights.
4. Budget short of the full price but above the floor → agreed at the budget;
   below the floor → "Above your budget" with "Meet $X".
5. Hire → test card `4242 4242 4242 4242` → campaign "In production", creator
   gets "You're hired" (in-app + email), Jobs shows the deliverables.
6. Turn "Let my agent accept" off on another creator → brand picks → creator
   confirms in Briefs → brand pays. Let a request sit 48 hours (or set
   `expires_at` in the past) → it expires and the brand can pick again.
7. Creator uploads a 16:9 video for a Reel → on autopilot it comes back "needs
   a fix" without reaching the brand; a 9:16 one reaches the brand as a
   watermarked preview with checks (loudness, resolution notes).
8. Creator delivers from "Use something I made on KAIZORA" (a Remix Studio
   result of their own asset) → works; a remix of a purchased asset is refused.
9. Brand asks for changes → creator sees the notes; round counter moves.
10. Brand approves the last deliverable → status "Delivered": originals
    download, rights records listed, creator paid (Stripe transfer), Earnings
    shows "Campaign · …". With Agency Library access: the files appear in the
    library under Brand › Campaign, private.
11. Non-exclusive rights → the creator's job shows a storefront draft (or
    "Not listed: it shows …" when the brand is visible). Publish → listing goes
    through moderation.
12. Posting: with no accounts connected, autopilot schedules "post it yourself"
    posts; when due, the brand gets a reminder; "Mark posted" with a link closes
    the campaign. With Instagram connected (test user), the post publishes.
13. Creator withdraws before delivering → full refund; brand back to the
    shortlist. Brand cancels before hiring → nothing charged.
14. Reviews: after step 10, the brand's campaign page shows "How did <name>
    do?" → rate, untick "Show <brand>" → post. The creator gets a notification;
    their job page shows the review (with the brand's name, marked as not
    public) and a reply box; reply once → the box goes away. The creator's
    profile (`/campaigns/creators/<id>`, also linked from their card) shows
    1 campaign delivered, the on-time and approved-first-time rates, the
    review with "A verified KAIZORA brand" and the reply; the brand isn't
    under "Brands they've worked with". Edit the review → saved; set the
    review's `created_at` back 15 days → no Edit button, and the API refuses.
15. Track record in matching: on the next campaign in the same niche, the
    reviewed creator's card shows the stars and level, and the shortlist
    reason line ends with "…, 5.0★ from 1 review".

16. Agent guidelines and memory (after `20261106_agent_memory.sql`):
    - New campaign for a brand → change the summary and a don't, approve → in
      `agent_memory` the row has outcome `edited` and a lesson quoting both
      changes.
    - New campaign for the same brand → the timeline says "Drafted the brief,
      learning from an earlier draft for this brand", and the draft reflects
      the change.
    - New campaign for a different brand on the same account → no "learning
      from" in the timeline.
    - "Redraft" → a box asks what should change; write "Shorter summary, and
      mention the code GLOW20" → the timeline shows the request, the first row
      is `rejected` with that note in its lesson, and the new draft makes the
      change and keeps the rest. The code appears in this brief, not in the
      next campaign's.
    - "Redraft" with the box empty → still works, and the lesson says the
      draft was thrown out.
    - Add a line to `agents/campaigns/brief.md` (for example "Always write
      three key messages"), restart, draft a brief → it follows the line.

17. Remix Studio agent, creator (after `20261118_campaign_remix_runs.sql`, with
    Remix credits on the creator's account):
    - On a hired job, a Reel → "Have the agent make it from my files" → pick a
      product photo you own → the request is filled from the brief → spend
      limit 250 → "Send to the agent". After a minute or two the status says
      "Agent working", and the activity feed says the agent started.
    - When the studio job finishes, the version appears on the deliverable
      ("made on KAIZORA"), the check agent looks at it, and the brand gets it
      to review. The result is also in the creator's vault, private.
    - Again with "Send it to the brand as soon as it's ready" off → status
      "Ready" → "Send it to the brand" sends the studio project's newest
      version.
    - Spend limit "nothing (price it only)" → "Needs your approval" with the
      price → "Approve in the Remix Studio" → approve there → back on the job,
      the status moves to working, then the version arrives.
    - Pick a remix of someone else's asset as a source → refused before the
      studio is asked. An audio deliverable shows why the agent can't make it.
18. Remix Studio agent, no creator:
    - New campaign with 1 Reel + 1 product photo → approve the brief → "Or make
      it with your own agent" → "Make it with my agent" → status "In
      production", no shortlist, no payment. Creators who had quotes see them
      as not chosen.
    - On each deliverable, pick the brand's own files → "Send to the agent".
      Results arrive for review; "Ask for changes" with notes → the agent makes
      a new version from the one reviewed.
    - Approve both → "Delivered": originals download, the details say "Made
      by: Your Remix Studio agent", no review panel, no payout.
    - A campaign with a voiceover in its plan → the offer says audio is why it
      can't, and the button isn't there.

19. Your own creators (after `20261125_campaign_creator_network.sql`), with
    two creators open to briefs:
    - Brand → Find creators: filter by Skincare + Instagram + budget $250 → only
      creators whose full price for one Reel fits; no rates on the cards.
    - "Add to my creators" on one → My creators (1) lists them; remove and add
      again works.
    - "Invite to a campaign" → a campaign still in brief review → "Invited…".
      It shows under Details. Approve the brief → they're first on the
      shortlist, marked "You invited them", even if over the budget.
    - On a campaign that's picking (Pick a creator), invite another creator →
      they're on the shortlist at once, with a price.
    - New campaign with "Only my creators" → only team members are shortlisted;
      with none who fit → the "None of your creators fits" message.
    - "My creators first" with one team member → only them; "Find more
      creators" → every creator, with the "looked at every creator" note.
    - After a delivered campaign with a 5-star "would hire again" review, that
      creator is first on the next campaign's shortlist ("You approved their
      work on…"). A 3-star review on a later campaign takes that away.

## Known limits

- One creator per campaign. Several creators means several campaigns.
- Creators are only matched or invited if they've opened their campaign profile
  to briefs. Brands can invite creators by name from Find creators, but not by
  email someone who isn't on KAIZORA yet.
- "My creators" is one team per account: an agency's clients share it.
- No dispute flow: after something is delivered, cancelling or refunding goes
  through KAIZORA support (Stripe dashboard refund + the campaign row).
- Deliveries upload in one request (no resume); very large files on slow
  connections can fail and need re-sending.
- TikTok photo posts and Facebook Pages aren't published automatically (they're
  "post it yourself").
- Superadmin has no campaigns screen yet; use the tables (`campaigns`,
  `campaign_payments`) or the Stripe dashboard.
- Reviews can't be reported or taken down from the app yet; KAIZORA staff
  delete the row in `campaign_reviews` (the creator's record rebuilds itself).
  Creators don't review brands yet.
- Only the brief agent has guidelines and memory so far. Lessons from its
  drafts are all it learns from: which creator was picked, which prices were
  accepted and which deliveries came back aren't recorded yet.
- Changing an agent's guidelines takes a PR and a deploy; there's no screen to
  edit them live.
- The memory compares the draft with the brief at approval, so edits made
  after approval (before hiring) aren't learned from.
- The storefront agent's brand check is a model looking at a few frames; the
  listing still goes through normal moderation, and the creator decides.
- The Remix Studio agent works from vault assets (`assets`), not agency
  library files, because that is what the studio's intake takes. A brand
  uploads its product photos to My Vault first.
- A file the check agent sends back on an agent-made campaign isn't sent to
  the agent by itself; the brand presses "Send it to the agent again".
- One studio request per person at a time (the studio's own rule): starting a
  second deliverable while the agent is still reading the first one's files
  says to wait a minute.
