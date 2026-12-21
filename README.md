# Flourish

A personal life app: reminders, notes, goals, budget and money, habits, journal, projects and an AI assistant. It's an installable web app (PWA) that works on phones, tablets and computers.

- Live: https://missflourish.pages.dev and https://myflourish.pages.dev
- Hosting: Cloudflare Pages (Direct Upload of the `site/` folder)
- Data and accounts: Google Firebase (Auth and Firestore, Spark plan)
- Push reminders: Cloudflare Worker `stan-and-carol-push` (D1)
- Assistant: Cloudflare Worker `flourish-ai` (Workers AI), source in `workers/flourish-ai.js`

## Deploying an update
1. Change files in `site/`.
2. Bump the version in **three places**: `APP_VERSION` in `site/app.js`, `site/version.json`, and the two `?v=` stamps in `site/index.html`. Open apps update themselves when they see the new version.
3. Zip the contents of `site/` (not the folder itself) and upload to **both** Cloudflare Pages projects: `missflourish` and `myflourish`.

## If something breaks
In Cloudflare go to Workers & Pages → project → Deployments, open the last good version and choose **Rollback**. Do it for both projects.

## Notes
- The Firebase web config in `app.js` is public by design. Security comes from the Firestore rules, so each user can only read their own `users/{uid}` data.
- Don't commit API keys or secrets to this repo.
