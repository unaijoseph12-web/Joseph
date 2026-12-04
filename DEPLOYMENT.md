# RWANDA JUSTICE — deployment guide

## Netlify

This repository builds a production-ready static site into `dist/`. The build precompiles JSX before deployment and places React, ReactDOM and Supabase browser libraries in the local `vendor/` folder. The live page no longer needs those core JavaScript libraries from third-party CDNs.

Netlify settings are configured in `netlify.toml`:

- Production branch: `main`
- Base directory: leave blank
- Build command: `npm run build`
- Publish directory: `dist`

A push to `main` should start a Netlify deploy if the Netlify site is connected to this GitHub repository. Confirm the deploy in Netlify Deploys before announcing a release.

## GitHub Pages

The repository includes `.nojekyll` because this is a static HTML site, not a Jekyll project. The GitHub Actions workflow validates the main entry point before deploying.

## Release verification checklist

1. Confirm the latest commit is on `main`.
2. Confirm the deployment job finishes successfully.
3. Open the published site in a private/incognito browser window and refresh.
4. Check the landing page, registration/login, case submission and tracking, appointments, Ask Unai, citizen dashboard, owner/admin access, Gameworld and Settings.
5. Check the browser Console (F12) for script-loading or startup errors.
6. Verify Supabase authentication, database policies and Edge Functions separately; a successful static-site deploy does not prove backend services are healthy.

## Important security notes

- Never place Supabase service-role keys, SMTP passwords, AI provider keys, payment secrets or mobile-money PINs in `index.html` or other public files.
- A Supabase publishable/anon key may be used in the browser only when database Row Level Security and server-side authorization are correctly configured.
- Payment UI or a demo renewal is not proof of a real payment. Confirm payments on the server using the payment provider's verified callback/webhook before granting paid access.
- RWANDA JUSTICE is a prototype and should not be presented as an official government service without authorization.
