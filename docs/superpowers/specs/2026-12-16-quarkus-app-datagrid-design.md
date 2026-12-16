# Design: Quarkus client-app writing to spoke Data Grid

**Date:** 2026-12-16  
**Status:** Approved (user) — implementation plan ready  
 
**Related:** `helm/client-app` (landing nginx today); spoke DG `datagrid-cluster`; edge `OIDCPolicy` on `app.<hub>`; hub KC sessions on `kc-cache.<hub>` (out of scope here)

## Problem

`https://datagrid.<hub>/console` shows empty `sessions` / `oidc-tokens` because
`client-app` is an **nginx landing** that never opens Hot Rod. The Helm chart already
has Quarkus env/config paths (`landing.enabled: false`), but there is no Quarkus image
or source in-repo.

Users need a **real app path**: after OIDC at the edge, the pod writes app cache entries
into the **per-site** Data Grid so the hub edge REST/console for `datagrid.<hub>` shows
data (whichever spoke served the request).

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| App shape | Quarkus **replaces** nginx landing (same UX) |
| Auth | Edge keeps `OIDCPolicy` (+ identity headers); Quarkus does **not** run its own code flow |
| Identity | Prefer `x-auth-username` / `x-auth-name` / `x-auth-email` from Authorino |
| Data Grid | Hot Rod to **local** `datagrid-cluster.datagrid.svc:11222` (TOPOLOGY_AWARE + Service CA) |
| Caches | Write `sessions` and `oidc-tokens` (existing Cache CRs on spokes) |
| Image | Source in repo + **OpenShift BuildConfig/ImageStream** per spoke (approach 1) |
| Runtime | JVM (not native) for lab simplicity |

## Goals

- Login at `https://app.<hub>/` still works (edge OIDC → landing).
- Authenticated page load (or explicit session bootstrap) **puts** entries in spoke DG
  caches `sessions` and `oidc-tokens`.
- Console/REST via `https://datagrid.<hub>/` shows non-zero sizes after login (on the
  spoke that handled the request; no xsite).
- Keep `/probe/keycloak`, `/probe/datagrid`, `/whoami`, `/logout`, `/healthz` behavior
  (or Quarkus equivalents).
- Toggle: `landing.enabled: false` + image from ImageStream; can roll back to nginx.

## Non-goals

- Quarkus-owned OIDC authorization-code flow (edge already owns browser login).
- Writing Keycloak sessions into spoke DG (those stay on `kc-cache.<hub>`).
- Cross-site replication of app caches.
- Publishing a public Quay image as the primary path (optional later).
- Quarkus native binary.
- Full product UI beyond the current lab landing + cache proof.

## Design

### 1. Source layout

```
apps/client-app/          # Quarkus 3 Maven project
  src/main/java/...       # resources below
  src/main/resources/
    application.properties  # defaults; K8s overrides via env
    META-INF/resources/     # landing HTML/CSS/JS (ported from landing-configmap)
  Dockerfile / .s2i        # as required by BuildConfig strategy
```

Helm stays under `helm/client-app/`; BuildConfig templates either:

- live in `helm/client-app/templates/` (gated by `build.enabled`), or
- a small sibling chart / ApplicationSet component — prefer **same chart** with
  `build.enabled: true` on spokes only.

### 2. Runtime behavior

| Path | Behavior |
|------|----------|
| `GET /` | Serve landing; if `x-auth-username` present, **upsert** Hot Rod entries then render session bar |
| `GET /whoami` | JSON from identity headers (same contract as nginx) |
| `GET /logout` | Clear edge `jwt` cookie + 302 to KC end-session (same as today) |
| `/probe/*` | Proxy or client call to hub Keycloak/DG health (preserve landing probes) |
| `/healthz` / `/q/health` | Liveness/readiness for Deployment probes |

**Hot Rod writes (authenticated only):**

- Cache `sessions`: key = `username` (or `username:site`), value = JSON
  `{ "username", "site", "seenAt" }` with TTL aligned to Cache CR (~1h lifespan).
- Cache `oidc-tokens`: key = `username`, value = JSON
  `{ "name", "email", "site", "seenAt" }` — **claims metadata only**, not raw access
  tokens (edge holds JWT in HttpOnly cookie).

Credentials: existing Secret `client-app-dg-secret` (`client-app` /
`LabClientAppHotRod123!` per chart secrets) must match spoke DG identities.

TLS: mount Service CA bundle (already patterned in Helm) into trust store path.

### 3. Auth trust model

```
Browser → hub OIDCPolicy → JWT cookie → spoke Quarkus
                ↓
         AuthPolicy identity headers (x-auth-*)
```

Quarkus treats missing `x-auth-username` as anonymous (session bar hidden; no Hot Rod
write). It does **not** validate JWT locally in v1 (edge enforcement is the gate).
Optional later: validate JWT with JWKS if we want defense in depth.

### 4. Build & deploy

1. Git push → Argo syncs BuildConfig + Deployment on site-a and site-b.
2. BuildConfig (source strategy or Docker strategy from `apps/client-app`) → ImageStream
   tag e.g. `client-app:latest`.
3. Deployment `image: image-registry.openshift-image-registry.svc:5000/client-app/client-app:latest`
   (or equivalent), `landing.enabled: false`, JVM resources raised vs nginx
   (e.g. request 256Mi / limit 512Mi–1Gi).
4. First sync may show ImagePullBackOff until build completes — document wait/build logs.

### 5. Observability / verification

```bash
# After login as demo:
curl -sk -u 'developer:LabDevPass123!' \
  "https://datagrid.${HUB_SFX}/rest/v2/caches/sessions?action=size"
curl -sk -u 'developer:LabDevPass123!' \
  "https://datagrid.${HUB_SFX}/rest/v2/caches/oidc-tokens?action=size"
```

Expect ≥1 when traffic hit a spoke. Note 50/50 LB: size is per-site cluster; hub REST
may land on the other site and show 0 — retry or check both spoke Routes for lab demos.

Landing UI: session bar + optional “cache write: ok” status from a small `/api/cache-status`.

### 6. Docs touchpoints

- Update `docs/07-how-it-works.md` / `docs/08-active-active-passive.md`: app DG is
  populated by Quarkus Hot Rod, not Keycloak.
- README smoke: login → check `datagrid.<hub>` caches.

## Error handling

| Failure | Behavior |
|---------|----------|
| Hot Rod down / TLS | Log error; still serve landing; show probe/cache status as bad |
| Missing DG secret | Pod CrashLoop or clear startup fail — fix Secret before Ready |
| Build fails | Keep previous ImageStream tag if any; document `oc logs bc/client-app` |

## Testing (lab)

1. Build succeeds on site-a and site-b.
2. `https://app.<hub>/` → OIDC → landing with **Sesión · demo**.
3. `datagrid.<hub>` console or REST: `sessions` and/or `oidc-tokens` size ≥ 1.
4. Logout still clears JWT and returns through KC end-session.
5. Rollback: `landing.enabled: true` + nginx image restores previous lab UI.

## Open points (resolve in plan if needed)

- Exact BuildConfig strategy (Docker vs S2I binary) — prefer Docker multi-stage in-repo.
- Whether `/probe/datagrid` stays nginx-style proxy or Quarkus REST client (either OK).
- Cache key naming if both sites should be distinguishable in a single REST view
  (`username:site` recommended).
