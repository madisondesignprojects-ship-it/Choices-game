# Hosted Qwen command interpreter

Wayward World uses a remote Qwen model for command-language recovery. Players do **not** install Ollama, download a model, or run a local server. The browser sends unclear commands to a Cloudflare Worker, which calls Cloudflare-hosted Qwen and returns a normalized command. The existing deterministic game engine remains authoritative and decides whether the action is possible.

## Architecture

```text
Any browser/device
      |
      | rejected player command + current game context
      v
Cloudflare Worker (this repository: worker/index.ts)
      |
      v
Cloudflare Workers AI: @cf/qwen/qwen3.8-27b
      |
      | normalized command only
      v
Browser's deterministic game resolver
      |
      v
Validated game-state change
```

The model cannot mutate saves, inventory, NPC state, combat state, or world state. Its output is treated as a suggestion and is passed back through the same deterministic resolver.

## One-time owner setup

### 1. Create a Cloudflare account

Create or sign in to a Cloudflare account at https://dash.cloudflare.com/. Workers AI and Workers are managed from this account.

### 2. Add deployment credentials to GitHub

Create a Cloudflare API token using the **Edit Cloudflare Workers** template. Give it access to the account that will host the Worker.

In the GitHub repository, open **Settings → Secrets and variables → Actions** and add these repository secrets:

- `CLOUDFLARE_API_TOKEN`: the Cloudflare API token
- `CLOUDFLARE_ACCOUNT_ID`: the account ID shown on the Cloudflare dashboard

Do not put either value in source code, a public GitHub file, or the browser build.

### 3. Deploy the command API

In GitHub, open **Actions → Deploy Wayward World Command API → Run workflow**.

The workflow deploys the Worker configured in `wrangler.jsonc`. It uses Cloudflare's AI binding, so the browser never receives a Cloudflare credential. The Worker also restricts browser origins to the Wayward World GitHub Pages origin and local development, limits request size, and applies a per-IP request throttle.

After deployment, Cloudflare shows a URL similar to:

```text
https://wayward-world-command.YOUR-SUBDOMAIN.workers.dev
```

### 4. Connect GitHub Pages to the Worker

In GitHub, return to **Settings → Secrets and variables → Actions → Variables** and create this repository variable:

- Name: `WAYWARD_COMMAND_API_URL`
- Value: the Worker URL from step 3, without a trailing slash and without `/interpret`

Then open **Actions → Publish GitHub Pages → Run workflow**. The Pages build injects this public endpoint URL into the browser app. It is not a secret.

Once this is set, any device opening the published game uses the same hosted command interpreter. Players do not configure anything.

## Cost and limits

Cloudflare Workers has a free plan and Workers AI has a daily free allocation, but this should not be treated as unlimited free inference. The current Qwen 3.8 27B model page publishes token-based rates (check the live model and pricing pages before opening the game widely):

- Model: https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/
- Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/

The Worker throttles requests to reduce accidental or abusive usage. This is an approximate per-location limit, not a strict global quota. Review Cloudflare usage before sharing the game broadly.

## Local development

The frontend can run without the AI endpoint; rejected commands simply use the normal game response. To test AI locally, set `VITE_COMMAND_API_URL` to the deployed Worker URL before running Vite. The Worker allows `http://localhost:5173` for this purpose.

## Troubleshooting

- **AI assistance never activates:** confirm the GitHub Actions variable `WAYWARD_COMMAND_API_URL` exists, then rerun the GitHub Pages publish workflow.
- **CORS / origin error:** open the game from the official GitHub Pages origin. Only the listed origins are allowed.
- **429 response:** the Worker request throttle was reached; wait briefly and retry.
- **503 response:** Cloudflare's model service may be temporarily unavailable. The game falls back to its normal resolver response.
- **Model output rejected:** the Worker returns no usable command, and the game does not execute an AI-invented action.

This is the first hosted integration. It improves wording tolerance but does not make unsupported game mechanics magically available; new verbs and interactions still need corresponding deterministic engine support.
