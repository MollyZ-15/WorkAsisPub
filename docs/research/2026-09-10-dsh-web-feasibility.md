# dsh Web Feasibility: Verified Foundation

Date: 2026-09-10. This is a dependency/configuration foundation, not completed Web integration.

## Required Destination

Embed the official dsh UI in a floating iframe with fullscreen and native settings.
An enforced global gate must cover foreground and background activity. All activity
must share the native model selection. These requirements remain unchanged and are
not implemented by this foundation. Do not switch the bridge to the Web profile
without implementing its transport.

## Reproduced Dependency Route

Probes ran in an isolated temporary directory on macOS, Node 26.7.0 / npm 11.19.0,
without model credentials or inference requests. No public listeners were opened.

```sh
npm view @deepseek-ai/dsh@0.1.2-rc.1 version
npm view @deepseek-ai/dsh-sdk-client dist-tags versions --json
npm install --omit=dev --no-audit --no-fund --fetch-retries=0 --fetch-timeout=15000 \
  @deepseek-ai/dsh@0.1.2-rc.1
npm install --omit=dev --no-audit --no-fund --fetch-retries=0 --fetch-timeout=15000 \
  @deepseek-ai/dsh-sdk-client@0.1.2-rc.1
```

- Both original top-level pins existed, but the combined install with SDK
  `0.0.1-rc.1` timed out after 180 seconds. Dependency resolution logged registry
  404s for `dsh-type-meta`, `dsh-paths`, and `dsh-tasks`; a separate `npm view`
  confirmed `dsh-type-meta@0.0.1-rc.1` returned E404.
- CLI-only installation succeeded: 521 packages in approximately three minutes.
  Adding matching SDK `0.1.2-rc.1` added one package in two seconds. `npm ls`
  confirmed matching CLI, SDK, and protocol versions. The missing-package graph
  was introduced by the obsolete SDK, not the CLI-only install.
- SDK `latest` still pointed to `0.0.1-rc.1`; use exact versions, not that tag.
  SDK `0.1.2-rc.1` declares an exact CLI dependency of `0.1.2-rc.1`.
- The matching SDK completed `DeepSeekHarness.start()` and `close()` successfully.
  Its supported launch options are top-level `profile`, `dshHome`, `processCwd`,
  and optional `dshBin`/`patches`/`env`, not nested `launch` options. It resolves
  its same-version CLI automatically. Session options include `cwd`, `provider`,
  and `model`.

## Live HTTP Evidence

Launched twice with an isolated home and minimal environment:

```sh
dsh --profile web --host 127.0.0.1 --port 0 --no-open
```

| Probe | Observed result |
| --- | --- |
| Root without cookie / invalid token | 401 |
| Valid root startup-token exchange | 303, Location: / |
| Authenticated root | 200 HTML containing `__DSH_BOOT__` |
| Four referenced JS/CSS assets | All 200 |
| API without cookie | 401 |
| Authenticated bare /api | 404; not an RPC-method test |
| Cross-site API request | 403 |
| Token exchange under /dsh/ | 404 |
| Authenticated page X-Frame-Options / CSP | Both absent |

Cookie attributes: `HttpOnly; SameSite=Strict; Path=/`, lifetime 30 days. No token
or cookie values are recorded here. Both Web processes exited with code 0; SDK
closure succeeded. Final process search found no probe processes and a connection
to the last listener failed after cleanup.

## Browser and Extension Evidence

A subsequent temp-only Playwright probe used the existing cached Chromium headless
shell on macOS. Both the embedding host and dsh bound to `127.0.0.1` at different
ports: same-site, cross-origin. No proxy was needed for this local topology.

- The embedding host returned 401 without its test session. This was not WorkAsis
  authentication and did not test real app logout or revocation.
- Native token bootstrap completed inside the iframe and redirected to clean `/`.
  The browser stored the native HttpOnly, SameSite=Strict cookie; reload restored
  the authenticated native frame. No token or cookie values were logged.
- The official sidebar, workspace chooser, mode selector and input rendered.
  Native Settings opened after dismissing the notice and choosing Configure later.
- All eight JS/CSS responses across initial load and reload succeeded. Native
  settings, models, providers, sessions and plugin-inventory RPCs returned 200.
- `/api/remote.mux` connected on initial load and reload; each connection sent three
  frames and received three, with no socket errors. No browser page errors or
  failed requests occurred in the successful runs. This was not streamed inference.
- Browser fullscreen succeeded with `document.fullscreenElement` equal to IFRAME.
  The expanded internal viewport was 1440 by 1000, with scroll width 1440. The temp
  iframe's outer box was 1442 by 1002 because of its one-pixel border on each side.
- Screenshots were captured and inspected: `iframe-floating.png`,
  `iframe-expanded.png`, and `iframe-native-settings.png`, in the temp probe's
  `dsh-feasibility.JECe50/cli-only/` directory under the approved opencode temp root.

A temp plugin loaded through `--patch` registered an exact `/api/session/prompt`
route with `ctx.webServer.register()`. It called
`ctx.connection.requestRejection(req)` before its deny response. Unauthenticated
requests returned 401; authenticated iframe requests returned 403 with the probe's
disabled response. Native settings/model reads and WebSocket transport still worked.
No model work was admitted. This proves a narrow authenticated deny extension, not
a global gate or active cancellation.

Published source confirms that `connection.rpc.intercept('/api', ...)` has only one
owner, already the native gateway; a second interceptor collides. Exact web-server
routes take precedence over prefix routes. `authenticatedUrl`, `authorizeIndex`,
and `requestRejection` are native auth extension methods. Different ports do not
isolate browser cookies; dsh additionally binds its signed cookie to the authority.

All owned browser contexts and listeners were closed, dsh exited with code 0, no
probe processes remained, and the final listener refused connections after cleanup.

## Integration Constraints

- Published connection code accepts token exchange only at `/`, redirects to `/`,
  and uses fixed `/api` transport paths. The Web bundle also serves `/plugins/...`.
  A simple `/dsh/*` prefix proxy is insufficient.
- Cookies are authority-bound. API trust checks reject cross-site requests and
  require any supplied Origin authority to match Host. Trusted-host configuration
   does not bypass this check. The same-hostname, different-port loopback iframe
   works in the tested browser; a production authenticated deployment is unverified.
- Published CLI code rejects `--host 0.0.0.0`. Container-local loopback requires a
  proxy in the same network namespace or another deliberately tested topology;
  ordinary separate-container access/port mapping does not reach that listener.
- Native settings Remote methods include namespace reads and updates. Session
  methods include `modelCatalog`, `selectModel`, `prompt`, and `cancel`.
  Model selection is session-local, not automatic cross-session sharing.
- `ctx.systemPrompt.section(...)` supports shared global prompt contributions and
  scoped overrides within a runtime. Separate SDK/Web processes need consistent
  extension/configuration loading; prompts are not automatically synchronized.
- Session cancellation uses `keepInbox: true`. It is not a global disable gate;
  future submissions, queued work, producers, and active execution all need policy.
  No official global-disable API was established by these probes.

## Foundation Boundary

The bridge remains SDK-based. Environment bootstrap now seeds only missing
`settings.yaml` using exclusive creation, preserving persisted native settings on
restart. Existing configuration presence does not prove model usability. The
bridge still selects provider/model from environment; native model sharing, live
configuration propagation, global gating, official iframe/fullscreen integration,
and real tool registration remain future work.

Not verified: inference, Node 24 Linux Docker build, or terminal/native-tool execution. npm 11 reported
unapproved native install scripts; these did not prevent the tested startup and
handshake but do not establish native-tool functionality.

Pending production requirements: WorkAsis authentication for every dsh resource,
including assets and WebSocket upgrades; revocation of established streams after
app logout; safe non-static native bootstrap; global default-off policy covering
native prompts, tools, schedules, queued/background work and active cancellation;
one native-selected model authority for all consumers; real capability/connection
checks; and native permanent deletion with verified storage ownership and cascades.
The prototype's host session and prompt-only deny route do not satisfy these.

The later incomplete AI-control placeholder slice was removed. No permanent
`ready: false` control routes or unconditional gateway/bridge rejection remain
from that slice. Existing gateway selection and SDK transport are preserved;
this foundation does not claim secure end-to-end Web integration.

## Primary Sources

Evidence came from the exact published npm tarballs and their shipped code/types:

- [SDK 0.1.2-rc.1 metadata](https://registry.npmjs.org/@deepseek-ai/dsh-sdk-client/0.1.2-rc.1): `lib/types/types.d.ts` and `api.d.ts`.
- [Web bundle 0.1.2-rc.1](https://registry.npmjs.org/@deepseek-ai/dsh-web-app/0.1.2-rc.1): `lib/startup.js`, `cordis.patch.yml`.
- [Connection 0.1.2-rc.1](https://registry.npmjs.org/@deepseek-ai/dsh-client-connection/0.1.2-rc.1): `lib/index.js`, authentication and trust checks.
- [Session controller](https://registry.npmjs.org/@deepseek-ai/dsh-api-session-controller/0.1.2-rc.1), [settings controller](https://registry.npmjs.org/@deepseek-ai/dsh-api-settings-controller/0.1.2-rc.1), and [system prompt](https://registry.npmjs.org/@deepseek-ai/dsh-system-prompt/0.1.2-rc.1): shipped types, implementation, and README.
