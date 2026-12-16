# Keycloak shared sessions + AuthPolicy OIDC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Both site Keycloaks share sessions via a hub Data Grid; `app.<hub>` is protected by Connectivity Link AuthPolicy (OIDC/Keycloak) with a demo user; document AA limits and AP GitOps weights.

**Architecture:** New Infinispan on hub-c (`datagrid-sessions`, Route `kc-cache.<hub>`). RHBK on spokes uses remote Hot Rod (`multi-site` + `clusterless`, disable `persistent-user-sessions`). AuthPolicy on hub `HTTPRoute/client-app` redirects unauthenticated browsers to Keycloak; `/probe/*` stays public. Edge weights remain the GitOps lever for active/passive.

**Tech Stack:** OCP 4.22, RHBK 26 Operator, Data Grid Operator, RHCL/Kuadrant AuthPolicy, Istio Gateway API (`helm/edge-proxy`), Argo ApplicationSets, Helm.

**Spec:** [docs/superpowers/specs/2026-12-16-kc-shared-sessions-design.md](../specs/2026-12-16-kc-shared-sessions-design.md)

## Global Constraints

- Hub sessions DG hostname: `kc-cache.{{ hub-route-suffix }}` — **not** the `datagrid.<hub>` edge component (app DG).
- Spoke app DGs unchanged (Hot Rod local); Postgres KC remains per-site.
- External Infinispan multi-site path is **experimental** in KC/RHBK 26 — document, do not claim prod-supported.
- Auth via **AuthPolicy** on hub edge (no oauth2-proxy).
- Lab passwords may live in values (existing pattern); do not put admin passwords in public HTML.
- Prefer minimal chart reuse (`helm/datagrid` + values file) over a new mega-chart.

## File map

| Path | Responsibility |
|------|----------------|
| `helm/datagrid/values-hub-sessions.yaml` | Hub sessions cluster sizing, ns, expose host key |
| `helm/datagrid/templates/_helpers.tpl` (+ expose) | Support hub expose via `hub-route-suffix` when `config.site` empty / `expose.hostPrefix` |
| `applicationset-instance.yaml` | Hub Application for datagrid-sessions |
| `helm/rhbk/templates/keycloak.yaml` | Features + cache-remote-* options |
| `helm/rhbk/templates/keycloakrealmimport.yaml` | User `demo` + roles |
| `helm/rhbk/values.yaml` | remoteCache + demoUser values |
| `helm/edge-proxy/templates/authpolicy-client-app.yaml` | AuthPolicy targeting HTTPRoute `client-app` |
| `helm/edge-proxy/values.yaml` | authPolicy toggle + issuer/client settings |
| `helm/client-app/templates/landing-configmap.yaml` | Show auth identity; document demo hint |
| `docs/07-how-it-works.md` | Sessions + AuthPolicy path |
| `docs/04-runbook-weights.md` or `docs/08-active-active-passive.md` | AA limits + AP GitOps |
| `docs/03-runbook-install.md` | Credentials / smoke OIDC |

---

### Task 1: Hub Data Grid for Keycloak sessions

**Files:**
- Create: `helm/datagrid/values-hub-sessions.yaml`
- Modify: `helm/datagrid/templates/_helpers.tpl` (expose host for hub)
- Modify: `helm/datagrid/templates/infinispan.yaml` if expose host helper changes
- Modify: `applicationset-instance.yaml` (hub list element)
- Test: `helm template` + lab `oc` health

**Interfaces:**
- Consumes: `hub-route-suffix` from `config.devDefaults` / Secret
- Produces: Infinispan in ns `datagrid-sessions`, Route host `kc-cache.<hub>`, Hot Rod user/password from values `credentials.*`

- [ ] **Step 1: Add expose helper for hub prefix**

In `helm/datagrid/templates/_helpers.tpl`, ensure expose host can be:

```yaml
{{- define "datagrid.exposeHost" -}}
{{- if .Values.expose.hostPrefix -}}
{{- printf "%s.%s" .Values.expose.hostPrefix (include "datagrid.configValue" (list . "hub-route-suffix")) -}}
{{- else -}}
{{- $suffixKey := printf "%s-route-suffix" .Values.config.site -}}
{{- printf "datagrid.%s" (include "datagrid.configValue" (list . $suffixKey)) -}}
{{- end -}}
{{- end -}}
```

Add `hub-route-suffix` to `config.devDefaults` in base `values.yaml` if missing (hub file will set it).

- [ ] **Step 2: Create `values-hub-sessions.yaml`**

```yaml
namespace: datagrid-sessions
clusterName: kc-sessions
config:
  site: ""
  useDevDefaults: true
  devDefaults:
    hub-route-suffix: "apps.ocp.kvr5m.sandbox3800.opentlc.com"
expose:
  hostPrefix: kc-cache
  routeTimeout: "60s"
replicas: 3
# keep resources modest for lab; reuse credentials block with distinct passwords
credentials:
  developer:
    password: "LabKcCacheDev123!"
  admin:
    password: "LabKcCacheAdmin123!"
  clientApp:
    password: "LabKcCacheHotRod123!"
caches:
  sessions:
    maxCount: 100000
    lifespan: 3600000
    maxIdle: 1800000
  oidcTokens:
    maxCount: 50000
    lifespan: 300000
    maxIdle: 300000
```

Note: RHBK remote cache may expect specific cache names — adjust in Task 2 spike if Operator docs require `sessions`, `clientSessions`, etc. Create additional Cache CRs in a follow-up commit inside this task if the spike lists exact names.

- [ ] **Step 3: Register hub Application**

In `applicationset-instance.yaml` under `datagrid-ha-hub` list elements, add:

```yaml
      - name: datagrid-sessions
        namespace: datagrid-sessions
        path: helm/datagrid
        sync_wave: "3"
```

Extend the hub ApplicationSet template to pass an extra valueFile when name is `datagrid-sessions`. Because the current template only has `values.yaml`, either:

**Option A (preferred):** change hub generator elements to include `valueFile` and template:

```yaml
      - name: datagrid-sessions
        namespace: datagrid-sessions
        path: helm/datagrid
        sync_wave: "3"
        valueFile: values-hub-sessions.yaml
```

```yaml
        helm:
          valueFiles:
          - values.yaml
          - '{{.valueFile}}'
```

Only add `valueFile` key on elements that need it; for acm-governance/edge-proxy use `valueFile: values.yaml` (duplicate ok) **or** use two ApplicationSets. Simplest: set `valueFile: values.yaml` on existing hub apps and `values-hub-sessions.yaml` on datagrid-sessions.

- [ ] **Step 4: Render and verify locally**

```bash
helm template dg-sess helm/datagrid -f helm/datagrid/values.yaml -f helm/datagrid/values-hub-sessions.yaml | grep -E 'kind:|host:|namespace:'
```

Expected: `namespace: datagrid-sessions`, host `kc-cache.apps.ocp.kvr5m.sandbox3800.opentlc.com`.

- [ ] **Step 5: Commit**

```bash
git add helm/datagrid applicationset-instance.yaml
git commit -m "feat: hub Data Grid for Keycloak shared sessions"
```

---

### Task 2: Spike + wire RHBK remote Infinispan

**Files:**
- Modify: `helm/rhbk/templates/keycloak.yaml`
- Modify: `helm/rhbk/values.yaml`
- Modify: `helm/rhbk/templates/_helpers.tpl` (kc-cache host helper)
- Test: Keycloak pods Ready; optional Hot Rod connectivity from spoke

**Interfaces:**
- Consumes: `kc-cache.<hub>` + Hot Rod password `LabKcCacheHotRod123!` (or values key)
- Produces: Keycloak CR with remote cache features enabled

- [ ] **Step 1: Spike Operator-supported fields (lab cluster)**

```bash
oc --context site-a-context explain keycloak.spec.additionalOptions
oc --context site-a-context get keycloak keycloak -n keycloak -o yaml | head -5
# Check RHBK docs / CRD for features.enable / features.disable
oc get crd keycloaks.k8s.keycloak.org -o yaml | grep -A2 -i feature | head -40
```

Record exact option names. Expected pattern (adjust if CRD differs):

- features enabled: `multi-site`, `clusterless`
- features disabled: `persistent-user-sessions`
- additionalOptions / env: `cache-remote-host`, `cache-remote-port`, `cache-remote-username`, `cache-remote-password` (or Secret refs if supported)

- [ ] **Step 2: Helpers + values**

`_helpers.tpl`:

```yaml
{{- define "rhbk.kcCacheHost" -}}
{{- printf "kc-cache.%s" (include "rhbk.configValue" (list . "hub-route-suffix")) -}}
{{- end -}}
```

`values.yaml` add:

```yaml
remoteCache:
  enabled: true
  port: 11222
  username: "developer"
  password: "LabKcCacheHotRod123!"
```

- [ ] **Step 3: Update Keycloak CR template**

Replace `features.enabled: [persistent-user-sessions]` with conditional remote mode when `remoteCache.enabled`:

```yaml
  features:
    enabled:
    - multi-site
    - clusterless
    disabled:
    - persistent-user-sessions
  additionalOptions:
  - name: cache-remote-host
    value: {{ include "rhbk.kcCacheHost" . | quote }}
  - name: cache-remote-port
    value: {{ .Values.remoteCache.port | quote }}
  - name: cache-remote-username
    value: {{ .Values.remoteCache.username | quote }}
  - name: cache-remote-password
    value: {{ .Values.remoteCache.password | quote }}
  # remove or gate cache-stack jdbc-ping when remoteCache.enabled
```

If Operator rejects unknown options, use `unsupported.podTemplate` env `KC_CACHE_REMOTE_*` per spike.

- [ ] **Step 4: Sync rhbk apps; verify**

```bash
# after push/sync
oc --context site-a-context -n keycloak get keycloak keycloak -o jsonpath='{.status.conditions}'
oc --context site-a-context -n keycloak logs statefulset/keycloak --tail=50 | grep -iE 'remote|infinispan|cache-remote|ERROR'
```

Expected: Ready=True; no fatal remote connection loop.

- [ ] **Step 5: Commit**

```bash
git add helm/rhbk
git commit -m "feat: RHBK remote cache to hub kc-sessions Data Grid"
```

---

### Task 3: Demo user in realm import

**Files:**
- Modify: `helm/rhbk/templates/keycloakrealmimport.yaml`
- Modify: `helm/rhbk/values.yaml`

**Interfaces:**
- Produces: user `demo` / password from values; role `data-reader`

- [ ] **Step 1: Add values**

```yaml
realm:
  demoUser:
    username: demo
    password: "LabDemoUser123!"
    email: demo@example.com
```

- [ ] **Step 2: Add users section to realm import**

Under `spec.realm`, after `roles`:

```yaml
    users:
    - username: {{ .Values.realm.demoUser.username | quote }}
      enabled: true
      email: {{ .Values.realm.demoUser.email | quote }}
      emailVerified: true
      firstName: Demo
      lastName: User
      credentials:
      - type: password
        value: {{ .Values.realm.demoUser.password | quote }}
        temporary: false
      realmRoles:
      - data-reader
```

- [ ] **Step 3: Sync and verify login API**

```bash
HUB_SFX=apps.ocp.kvr5m.sandbox3800.opentlc.com
curl -sk -X POST "https://keycloak.${HUB_SFX}/realms/datagrid/protocol/openid-connect/token" \
  -d "client_id=client-app" \
  -d "client_secret=LabClientAppOidc123!" \
  -d "grant_type=password" \
  -d "username=demo" \
  -d "password=LabDemoUser123!"
```

Note: password grant may be disabled on `client-app` (`directAccessGrantsEnabled: false`). If so, enable it **only for lab** on client-app **or** use a public test via browser AuthPolicy in Task 4. Prefer enabling `directAccessGrantsEnabled: true` on client-app for lab token tests only.

- [ ] **Step 4: Commit**

```bash
git add helm/rhbk
git commit -m "feat: add Keycloak demo user for OIDC lab verification"
```

---

### Task 4: AuthPolicy on hub `HTTPRoute/client-app`

**Files:**
- Create: `helm/edge-proxy/templates/authpolicy-client-app.yaml`
- Modify: `helm/edge-proxy/values.yaml`
- Modify: `helm/edge-proxy/Chart.yaml` (bump version)
- Test: curl without token → 302/401; with Bearer → 200; `/probe/*` still 200 without auth

**Interfaces:**
- Consumes: issuer `https://keycloak.<hub>/realms/datagrid`, client `client-app`
- Produces: AuthPolicy Accepted/Enforced on route `client-app`

- [ ] **Step 1: values**

```yaml
authPolicy:
  enabled: true
  name: client-app-oidc
  realm: datagrid
  clientId: client-app
  # exclude probes from auth
  skipPathPrefixes:
  - /probe/
  - /healthz
```

- [ ] **Step 2: AuthPolicy template**

Create `helm/edge-proxy/templates/authpolicy-client-app.yaml` gated by `authPolicy.enabled`. Align fields to live CRD (`oc explain authpolicy.spec` on hub). Skeleton (adjust to CRD):

```yaml
{{- if .Values.authPolicy.enabled }}
{{- $hub := include "edge-proxy.configValue" (list . "hub-route-suffix") }}
{{- $issuer := printf "https://keycloak.%s/realms/%s" $hub .Values.authPolicy.realm }}
apiVersion: kuadrant.io/v1
kind: AuthPolicy
metadata:
  name: {{ .Values.authPolicy.name }}
  namespace: {{ .Values.namespace }}
  labels:
    {{- include "edge-proxy.labels" . | nindent 4 }}
spec:
  targetRef:
    group: gateway.networking.k8s.io
    kind: HTTPRoute
    name: client-app
  # when: exclude /probe/ — use CRD predicate syntax from explain
  rules:
    authentication:
      "keycloak-oidc":
        jwt:
          issuerUrl: {{ $issuer | quote }}
    response:
      unauthenticated:
        code: 302
        headers:
          location:
            value: {{ printf "%s/protocol/openid-connect/auth?client_id=%s&redirect_uri=https%%3A%%2F%%2Fapp.%s%%2F&response_type=code&scope=openid" $issuer .Values.authPolicy.clientId $hub | quote }}
{{- end }}
```

If JWT-only AuthPolicy cannot complete browser code flow, spike `OIDCPolicy` (RHCL) with same targetRef and document the CR kind chosen in a short comment in the template. Functional requirement unchanged.

- [ ] **Step 3: Verify CRD + apply via Argo**

```bash
oc --context hub-c explain authpolicy.spec.rules
oc --context hub-c -n edge-proxy get authpolicy
oc --context hub-c -n edge-proxy describe authpolicy client-app-oidc
```

Expected: Accepted=True, Enforced=True (or equivalent).

- [ ] **Step 4: HTTP checks**

```bash
HUB_SFX=apps.ocp.kvr5m.sandbox3800.opentlc.com
curl -skI "https://app.${HUB_SFX}/" | head -15
# expect 302 to keycloak …/auth?… OR 401 if redirect not configured yet
curl -sk -o /dev/null -w "%{http_code}\n" "https://app.${HUB_SFX}/probe/keycloak"
# expect 200
TOKEN=$(curl -sk -X POST "https://keycloak.${HUB_SFX}/realms/datagrid/protocol/openid-connect/token" \
  -d "client_id=client-app" -d "client_secret=LabClientAppOidc123!" \
  -d "grant_type=password" -d "username=demo" -d "password=LabDemoUser123!" \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
curl -sk -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $TOKEN" "https://app.${HUB_SFX}/"
# expect 200
```

- [ ] **Step 5: Commit**

```bash
git add helm/edge-proxy
git commit -m "feat: AuthPolicy OIDC for hub client-app HTTPRoute"
```

---

### Task 5: Landing shows auth context + demo hint

**Files:**
- Modify: `helm/client-app/templates/landing-configmap.yaml`
- Modify: `helm/client-app/Chart.yaml` (bump)

**Interfaces:**
- Consumes: optional headers from Authorino (document actual header names after Task 4)
- Produces: UI copy for OIDC demo user; probes unchanged

- [ ] **Step 1: Update landing HTML**

Add a card/section:

- Title: “Login OIDC (AuthPolicy)”
- Text: usuario lab `demo` / ver runbook para password
- JS: read `document` is not enough for gateway headers — show note “Si AuthPolicy inyecta identidad, visible en respuesta autenticada”; optionally display any meta injected if using a tiny nginx `auth_request` is out of scope. Minimum: static instructions + link to `https://app.<hub>/` (same) and Keycloak account.

If AuthPolicy forwards identity headers to upstream, add nginx `proxy_set_header` is N/A (edge terminates auth). For spoke nginx, headers arrive as request headers — print via a small CGI is heavy; instead add:

```html
<p class="meta">OIDC lab user: <code>demo</code> · Auth enforced at hub AuthPolicy</p>
```

Bump chart version; sync client-app.

- [ ] **Step 2: Commit**

```bash
git add helm/client-app
git commit -m "docs(ui): landing hints for AuthPolicy OIDC demo user"
```

---

### Task 6: Documentation (AA limits, AP GitOps, credentials, how-it-works)

**Files:**
- Create: `docs/08-active-active-passive.md` (or expand `04`)
- Modify: `docs/07-how-it-works.md`
- Modify: `docs/03-runbook-install.md` (credentials + OIDC smoke)
- Modify: `README.md` (link doc 08)
- Modify: `docs/00-executive-summary.md` (one paragraph on shared sessions + AuthPolicy)

- [ ] **Step 1: Write `docs/08-active-active-passive.md`**

Must include:

1. **Activo/activo (50/50)** — table of limitations (hub DG SPOF for SSO, experimental remote ISPN, app cache not shared, Postgres per site, latency).
2. **Activo/pasivo por GitOps** — exact steps:

```yaml
# helm/edge-proxy/values.yaml
backends:
  siteA: { weight: 100 }
  siteB: { weight: 0 }
```

```bash
git add helm/edge-proxy/values.yaml
git commit -m "ops: active-passive drain site-b"
git push origin main
oc -n openshift-gitops patch application edge-proxy --type merge \
  -p '{"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
oc -n edge-proxy get httproute client-app -o jsonpath='{.spec.rules[0].backendRefs}' ; echo
```

3. Rollback to 50/50.
4. **Lab credentials** (values-based; remind `keycloak-initial-admin` is cluster-generated):

| System | Where | User | Password source |
|--------|-------|------|-----------------|
| KC Admin | `https://keycloak.<hub>/admin/` | `temp-admin` (typical) | `oc -n keycloak get secret keycloak-initial-admin` |
| KC demo | realm datagrid | `demo` | `LabDemoUser123!` in rhbk values |
| DG app | spoke / hub edge datagrid | `admin` / `developer` | datagrid values |
| DG KC sessions | `kc-cache.<hub>` | `developer` | values-hub-sessions |

5. How to view sessions: KC Admin → realm datagrid → Sessions; optional DG console on hub sessions ns.

- [ ] **Step 2: Update `07-how-it-works.md`** with sequence: browser → AuthPolicy → KC; KC → Hot Rod → hub DG sessions; app data → spoke DG.

- [ ] **Step 3: Commit**

```bash
git add docs README.md
git commit -m "docs: shared KC sessions, AuthPolicy OIDC, AA/AP GitOps"
```

---

### Task 7: End-to-end lab verification

**Files:** none (verification only)

- [ ] **Step 1: Hub DG sessions healthy**

```bash
oc --context hub-c -n datagrid-sessions get infinispan,pods,route
curl -sk "https://kc-cache.apps.ocp.kvr5m.sandbox3800.opentlc.com/rest/v2/cache-managers/default/health/status" -u 'developer:LabKcCacheHotRod123!'
```

- [ ] **Step 2: OIDC + AuthPolicy**

Browser: open `https://app.apps.ocp.kvr5m.sandbox3800.opentlc.com/` → redirect login → `demo` / `LabDemoUser123!` → landing 200.

- [ ] **Step 3: Session survives active/passive drain**

1. Login via hub app.
2. Set `siteB.weight: 0`, sync edge-proxy.
3. Reload app — still authenticated (no re-login).
4. Restore 50/50.

- [ ] **Step 4: Confirm probes still public**

```bash
curl -skL -o /dev/null -w "%{http_code}\n" "https://app.apps.ocp.kvr5m.sandbox3800.opentlc.com/probe/datagrid"
```

Expected: `200`

---

## Spec coverage check

| Spec item | Task |
|-----------|------|
| Hub DG sessions + Route kc-cache | Task 1 |
| RHBK remote cache / features | Task 2 |
| Demo user | Task 3 |
| AuthPolicy on client-app | Task 4 |
| Landing / demo UX | Task 5 |
| AA limits + AP GitOps + credentials docs | Task 6 |
| E2E verify | Task 7 |
| No oauth2-proxy | Task 4 (AuthPolicy only) |
| Experimental caveat documented | Task 6 |

## Placeholder scan

No TBD/TODO left in steps; CRD field names for AuthPolicy/Keycloak features are explicitly “adjust after `oc explain` / spike” in Tasks 2 and 4.
