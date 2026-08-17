# Environment Setup

This repo is configured to run in only two environments: staging and production.

## Files

- `.env.staging`: staging secrets and URLs
- `.env.production`: production secrets and URLs
- `.env.staging.example`: staging template
- `.env.production.example`: production template

## Commands

- `npm run staging`: run `next dev` with `.env.staging`
- `npm run staging:build`: build with `.env.staging`
- `npm run staging:start`: start with `.env.staging`
- `npm run production`: run `next dev` with `.env.production`
- `npm run production:build`: build with `.env.production`
- `npm run production:start`: start with `.env.production`

## Recommended setup

1. Create `.env.staging` from `.env.staging.example`.
2. Create `.env.production` from `.env.production.example`.
3. Use staging Supabase, Stripe, webhooks, and app URLs in `.env.staging`.
4. Use production Supabase, Stripe, webhooks, and live URLs in `.env.production`.
5. Keep `NEXT_PUBLIC_APP_ENV` aligned with the file you are using.

## Notes

- Do not commit real secrets.
- `staging` and `production` should each have their own Stripe webhook secret.
- `NEXT_PUBLIC_APP_URL` and `NEXT_PUBLIC_SITE_URL` should match the deployed frontend domain for each environment.
- Set `APP_URL` in Supabase Edge Function secrets to the public app base URL for that environment, such as your Railway domain, so functions like `run-agents` can call back into `/api/*` routes without relying on Vercel.
- The staging UI shows a persistent badge and top highlight so it is visually distinct from production.
- If you use Vertex AI, keep `GOOGLE_CLOUD_CREDENTIALS_JSON` on one line with escaped `\n` values.
