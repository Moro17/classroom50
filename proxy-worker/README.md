# Classroom 50 proxy Worker

Stateless Cloudflare Worker for the self-hosted web app. It exchanges the OAuth
code for a GitHub token and streams repository zip downloads. Nothing else.

Every commit to `main` runs `npx wrangler deploy` from this folder.

- `ALLOWED_ORIGINS` in `wrangler.toml` lists the exact site origins. Add a
  custom domain here, and add its `/login` URL to the GitHub OAuth App.
- `GITHUB_CLIENT_SECRET` is a Cloudflare secret on the Worker. Never commit it.
- The web app finds this Worker through the Pages build variable
  `VITE_GITHUB_PROXY_BASE`.
