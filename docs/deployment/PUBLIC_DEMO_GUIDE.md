# AEGIS RT public interactive demo

## Purpose and status

This branch prepares a static, browser-only demo from the sanitized public release. It uses the existing React Engineering Studio in `studio/`. No native backend, SDK, VM, SSH target, or local setup is required for visitors. The public site has not been deployed. Publishing, connecting a Vercel project, and changing the requested custom domain require operator authorization and remain unperformed.

## Local modes

The ordinary local app keeps its existing API client and `/v1` integration. Vite's development proxy is retained for local development. Production builds read `studio/.env.production`, which sets `VITE_APP_MODE=public-demo`. The public adapter fetches only static same-origin files below `/demo-data/`. It does not send application requests to `/v1`, loopback, private IP ranges, SSH, or a native runner. Mutating operations and live validation, build, run, cancel, and reproduce operations are unavailable in the public adapter.

For local public-mode preview, from `studio/` run:

```sh
npm ci
npm run build
npm run preview -- --host 127.0.0.1
```

For ordinary development mode, use `npm run dev`. Vite defaults to development mode, so the original local backend proxy continues to apply.

## Vercel project settings

Create or select a dedicated Vercel project named `aegis-rt-public-demo`. Set Root Directory to `studio/`, Framework Preset to Vite, Install Command to `npm ci`, Build Command to `npm run build`, and Output Directory to `dist`. Node.js 22.x is pinned through `package.json` and satisfies the locked Vite version. The checked-in `.env.production` supplies `VITE_APP_MODE=public-demo`, so no secret environment values are needed.

`vercel.json` configures the Vite build, SPA fallback, and response security headers. Connect `aegis.faizanmalik.me` only to this dedicated project after preview verification and authorization. Do not attach it to an unrelated project or change DNS as part of these steps.

The Vercel CLI was not installed in the preparation environment. After installing and authenticating it, verify the account with `vercel whoami`. Official commands are `npm install --global vercel@latest` and `vercel login`. See [Vercel CLI installation](https://vercel.com/docs/cli) and [Vercel CLI login](https://vercel.com/docs/cli/login).

After CLI authentication, from `studio/`, and after operator confirmation for production/domain actions:

```sh
vercel link
vercel deploy
# Verify the preview URL, direct hash routes, console, and network.
vercel deploy --prod
vercel domains add aegis.faizanmalik.me aegis-rt-public-demo
```

Use the Vercel project dashboard to confirm the root directory, production environment, build settings, domain ownership instructions, and the production deployment before aliasing the domain. The CLI's documented `vercel deploy --prod` creates a production deployment, while `vercel domains add` attaches a domain to a named project. See [Vercel CLI deployment](https://vercel.com/docs/cli/deploy) and [Vercel project configuration](https://vercel.com/docs/project-configuration).

## Judge workflow

1. Inspect Architecture.
2. Explore the read-only Contract.
3. Review generated QNX source and its verification plan.
4. Inspect the recorded Native Lab run and evidence.
5. Investigate the recorded 42 expected / 43 observed counterexample.
6. Compare recorded implementations and engineering intelligence.
7. Download the sanitized JSON evidence bundle.

The main Phase 05 run and Phase 04 counterexample trace are different records. Their run IDs and contract digests are shown separately. The counterexample is not presented as a fault within the Phase 05 digest. Do not describe the displayed runs as fresh execution.

## Evidence and licensing

Static demo fixtures are copied from sanitized JSON evidence in the public release. The displayed `system.c` was regenerated using the repository compiler from the public `industrial_control` specification, then SHA-256 checked against `generated_source_sha256` in `evidence/phase05/sanitized-native-run.json`. Both values are `d0ed75f79b7b4d6aaf5b37304e1f1eabdf86ec6d1c263e1f3f7c28770c04953b`. No QNX binary, SDK, license, VM image, credentials, or private target configuration is included in the Vercel output. QNX licensing of artifacts remains governed by the existing project review. This demo includes the source generated from the sanitized public specification; it does not claim that QNX proprietary toolchain materials are redistributable. The private release review retains a separate unresolved question about license authority to publish the interoperable OSS tool and use QNX SDP while authoring a codelab for a cash-prize category. This static deployment does not resolve that participation question.

## Rollback

For a production deployment, use Vercel's rollback to restore the prior production deployment, or promote the prior known-good deployment. See [Vercel rollback](https://vercel.com/docs/cli/rollback). Revert the production project to the last accepted demo commit if a source-level fix is needed. Keep the submitted `main` branch untouched.

## Limitations

Contract editing and arbitrary browser-side validation are disabled. Native compilation, target execution, reproduction, and live readiness checks require the local engineering environment. The demo presents static historical records, one generated source artifact and one plan. The evidence export is JSON, not ZIP. Deployment and custom-domain attachment are pending operator authorization.
