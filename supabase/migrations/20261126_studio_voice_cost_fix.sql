-- AI Costs showed the studio voice (ElevenLabs v3 on fal) 1,000 times too dear: each voice was logged
-- with its character count as the units of a per-1,000-character price (Charles 2026-11-18: 41 calls,
-- $610.50; the real cost is about $0.61). Fixed in lib/remix/studioVoice.ts; this corrects the rows
-- already written. A real voice costs well under $1 (5,000 characters at most = $0.50), so only the
-- inflated rows match, and running this twice changes nothing more.
update ai_usage_logs
set cost_usd = round((cost_usd / 1000)::numeric, 6)
where feature = 'remix_studio_voice'
  and model = 'fal-ai/elevenlabs/tts/eleven-v3'
  and cost_usd >= 1;
