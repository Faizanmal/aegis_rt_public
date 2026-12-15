# Public demo verification

## Current result

This document records local preparation and verification. A Vercel preview, public production URL, Vercel account authentication, domain configuration, and DNS have not been checked because the Vercel CLI is absent. Acceptance gates requiring a real deployment remain open.

## Build and tests

Run from `studio/`:

```sh
npm ci
npm test
npm run build
npm run preview -- --host 127.0.0.1
npx playwright test -c playwright.public-demo.config.ts
```

The public-demo Playwright suite covers initial flagship loading, reload/direct hash navigation, architecture and contract screens, read-only contract controls, generated source viewing, native run labeling, the 42/43 counterexample, recorded intelligence output, sanitized evidence download, mobile viewport, console errors, and forbidden backend/private network requests.

## Security and evidence audit

The production output is the Vite static build from `studio/`. No Vercel serverless API, FastAPI app, SSH executor, QNX SDK, binary, target image, credential, or private environment file is intended for upload. `.env.production` contains only `VITE_APP_MODE=public-demo`. Review the resulting `studio/dist/` contents and run the Playwright network assertion before each deployment.

The generated source was produced from the sanitized public specification using the repository compiler. Its SHA-256 matches the `generated_source_sha256` value in the Phase 05 native-run fixture. The Phase 04 event trace records expected response 42 and observed response 43 and is labeled as a separate run and system digest. The Phase 05 run contains two passing normal verdicts and two detected-fault verdicts, with independent result PASS. Historical output is never described as current execution.

The app's static adapter serves only same-origin files. The existing local `/v1` API integration remains in place for non-public mode. Public mode's build has no backend service or endpoint deployment. Browser runtime verification must confirm no requests to `/v1`, loopback, or private-network addresses.

## Acceptance gates

| Gate | Status | Evidence or remaining work |
| --- | --- | --- |
| G01 Submitted main preserved | PASS locally | Work is on separate local branch `codex/public-demo` based on sanitized release. No main changes or push performed. |
| G02 No local backend required | PASS | Production-preview Playwright passed without a backend service. |
| G03 No QNX VM required | PASS | Browser-preview Playwright passed with no QNX VM or native service. |
| G04 Genuine evidence accurate | PASS with scope note | Phase 05 run and separate Phase 04 fault trace retain source IDs and digests. |
| G05 Public demo identified | PASS | Playwright verified the public-mode banner and read-only message. |
| G06 Native endpoints inaccessible | PASS in tested build | Playwright observed no `/v1`, localhost, or private-network requests. Vercel routing remains unverified. |
| G07 Supported routes | PASS | Direct-load and refresh checks passed for all 11 workspace routes. |
| G08 Production build | PASS | Final `npm run build` passed. One non-fatal module-directive warning is emitted by `react-compiler-runtime`. |
| G09 Regression tests | PASS | Vitest 12/12 and public-demo Playwright 6/6 passed. |
| G10 Sensitive/restricted artifacts | PASS for built output | `studio/dist/` contains 15 static files. Scan found no drive paths, private keys, QNX license files, private IP strings, binaries, SDK, or images. |
| G11 Vercel deployment | BLOCKED | Vercel CLI is not installed. Authentication and deployment could not be checked. |
| G12 Public URL without login | NOT DEPLOYED | Cannot verify until a Vercel project is created and deployed. |
| G13 Browser console/network | PASS locally, hosted pending | Playwright reported no page errors and no backend/private network requests. Hosted checks require deployment. |
| G14 Existing local application | Preserved by code path, integration not retested | Original API object and local `/v1` proxy remain. The local backend was not started for this public-mode test. |

## Operator follow-up after authorization

1. Install and authenticate Vercel CLI with `npm install --global vercel@latest`, `vercel login`, and `vercel whoami`.
2. Push only `codex/public-demo` to the existing public repository after reviewing the diff.
3. Create/connect a dedicated Vercel project and set Root Directory to `studio/`.
4. Deploy a preview, test without login, inspect browser console and requests, then authorize production.
5. Attach `aegis.faizanmalik.me` to the dedicated project only after domain verification.
6. Re-run the local mode smoke test and public-demo Playwright suite from a clean checkout.

For rollback, use Vercel rollback to restore the prior known-good production deployment. Keep the submitted main branch untouched.

## Separate licensing follow-up

The private project's `docs/release/LICENSE_REVIEW.md` contains an unresolved question about whether the entrant's QNX license permits both publishing the free interoperable OSS tool and using QNX SDP while authoring/submitting a codelab for a cash-prize category. This public static demo redistributes no QNX SDK, OS, headers, libraries, VM image, or compiled QNX binary. The unresolved codelab eligibility question remains for the operator to resolve with the controlling license or QNX licensing before claiming that prize category.
