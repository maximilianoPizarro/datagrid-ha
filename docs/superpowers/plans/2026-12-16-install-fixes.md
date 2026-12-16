# Install Path Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the documented install path (`docs/03-runbook-install.md` → `applicationset-instance.yaml`) succeed without ACM CRD races, dual GitOps ownership, missing Keycloak Routes, or wrong InstallPlan timing.

**Architecture:** Keep Helm + `applicationset-instance.yaml` as the single GitOps entrypoint. Gate MultiClusterHub behind a Helm flag; expose Keycloak via spoke OCP Routes; remove ACM Policy that duplicates OLM Subscriptions; align runbook/README with Routes-based edge proxy.

**Tech Stack:** Helm 3, OpenShift Routes, ACM MultiClusterHub, Argo CD ApplicationSets, Markdown runbooks.

## Global Constraints

- Entrypoint único: `applicationset-instance.yaml` (no aplicar Placement AppSets)
- OLM spokes: solo Helm (`helm/datagrid`, `helm/rhbk`)
- Keycloak CR: `ingress.enabled: false`; issuer host = hub; spoke exposure = Route template
- Legacy: deprecate in place — no borrar `base/`, `overlays/`, ni Placement AppSets
- Scope quirúrgico: charts + runbook/README; docs 00/04/06 solo donde contradigan Helm/Routes
- No Progressive Sync; no Sealed Secrets; no rewrite de `docs/05`

## File map

| File | Responsibility |
|------|----------------|
| `helm/acm-bootstrap/values.yaml` | Default `hub.createMultiClusterHub: false` |
| `helm/acm-bootstrap/templates/acm.yaml` | Conditionally render MultiClusterHub |
| `helm/acm-governance/templates/placements-policies.yaml` | Keep Placements only; drop operator Policy/Binding/PolicySet |
| `helm/acm-governance/values.yaml` | Drop unused `operators:` block |
| `helm/rhbk/templates/route.yaml` | Spoke Route → Keycloak Service |
| `helm/rhbk/values.yaml` + `values-site-*.yaml` | `expose.host` for spoke Route |
| `helm/client-app/values.yaml` | `authServerUrl` with `REPLACE_ME_*` |
| `clusters/hub-c/gitops/applicationsets/*.yaml` | DEPRECATED headers |
| `clusters/hub-c/gitops/gitopscluster.yaml` | DEPRECATED / not current path note |
| `docs/03-runbook-install.md` | Correct install sequence |
| `README.md` | Helm tree + single entrypoint |
| `docs/00-executive-summary.md`, `04`, `06` | Align edge = OCP Router |

---

### Task 1: ACM bootstrap two-phase (MCH gated)

**Files:**
- Modify: `helm/acm-bootstrap/values.yaml`
- Modify: `helm/acm-bootstrap/templates/acm.yaml`

**Interfaces:**
- Consumes: existing `hub.availabilityConfig`, `hub.disableHubSelfManagement`
- Produces: `hub.createMultiClusterHub` (bool, default `false`); MCH rendered only when `true`

- [ ] **Step 1: Write failing verification (MCH must be absent by default)**

Run:
```bash
helm template acm-bootstrap helm/acm-bootstrap/ | grep -c "kind: MultiClusterHub" || true
```
Expected before fix: `1` (fails the desired contract — we want `0`).

- [ ] **Step 2: Add value default**

In `helm/acm-bootstrap/values.yaml`, under `hub:` add:
```yaml
hub:
  availabilityConfig: High
  disableHubSelfManagement: false
  # false = fase 1 (Subscription only). true = fase 2 (después de CSV Succeeded)
  createMultiClusterHub: false
```

- [ ] **Step 3: Gate MultiClusterHub in template**

Replace the MultiClusterHub document in `helm/acm-bootstrap/templates/acm.yaml` with:
```yaml
{{- if .Values.hub.createMultiClusterHub }}
---
apiVersion: operator.open-cluster-management.io/v1
kind: MultiClusterHub
metadata:
  name: multiclusterhub
  namespace: {{ .Values.namespace }}
spec:
  availabilityConfig: {{ .Values.hub.availabilityConfig }}
  disableHubSelfManagement: {{ .Values.hub.disableHubSelfManagement }}
{{- end }}
```
Keep Namespace, OperatorGroup, and Subscription unconditional (above this block). Remove the obsolete comment that only said “apply after CSV” without gating.

- [ ] **Step 4: Verify default and enabled renders**

```bash
helm template acm-bootstrap helm/acm-bootstrap/ | grep -c "kind: MultiClusterHub" || true
# Expected: 0

helm template acm-bootstrap helm/acm-bootstrap/ --set hub.createMultiClusterHub=true | grep -c "kind: MultiClusterHub"
# Expected: 1
```

- [ ] **Step 5: Commit**

```bash
git add helm/acm-bootstrap/values.yaml helm/acm-bootstrap/templates/acm.yaml
git commit -m "$(cat <<'EOF'
fix: gate MultiClusterHub until ACM CSV is ready

Avoid helm install failing when the MultiClusterHub CRD is not installed yet.
EOF
)"
```

---

### Task 2: Remove ACM Policy that installs OLM operators

**Files:**
- Modify: `helm/acm-governance/templates/placements-policies.yaml`
- Modify: `helm/acm-governance/values.yaml`

**Interfaces:**
- Consumes: `clusterSet`, `clusters`, `gitopsNamespace`, `policiesNamespace`
- Produces: chart that no longer emits Policy `install-datagrid-rhbk-operators`, PlacementBinding `bind-install-operators`, or PolicySet `datagrid-rhbk-policyset`

- [ ] **Step 1: Write failing verification**

```bash
helm template acm-gov helm/acm-governance/ | grep -c "install-datagrid-rhbk-operators" || true
```
Expected before fix: `>=1`. Desired after: `0`.

- [ ] **Step 2: Trim `placements-policies.yaml`**

Keep only the two `Placement` resources (`active-datagrid-sites` in gitops + policies namespaces). Delete the Policy, PlacementBinding, and PolicySet documents entirely from this file.

Resulting file should contain only the two Placement YAML documents (with leading `---` as today).

- [ ] **Step 3: Remove unused `operators:` from values**

In `helm/acm-governance/values.yaml`, delete the entire `operators:` block (datagrid/rhbk channels). Leave `clusters`, `clusterSet`, namespaces.

- [ ] **Step 4: Verify**

```bash
helm template acm-gov helm/acm-governance/ | grep -c "install-datagrid-rhbk-operators" || true
# Expected: 0

helm template acm-gov helm/acm-governance/ | grep -c "kind: Placement"
# Expected: 2

helm template acm-gov helm/acm-governance/ | grep -c "kind: Subscription" || true
# Expected: 0
```

- [ ] **Step 5: Commit**

```bash
git add helm/acm-governance/templates/placements-policies.yaml helm/acm-governance/values.yaml
git commit -m "$(cat <<'EOF'
fix: stop ACM Policy from owning DG/RHBK Subscriptions

Helm charts are the sole OLM owner on spokes to avoid InstallPlan races.
EOF
)"
```

---

### Task 3: Keycloak spoke Route + expose.host values

**Files:**
- Create: `helm/rhbk/templates/route.yaml`
- Modify: `helm/rhbk/values.yaml`
- Modify: `helm/rhbk/values-site-a.yaml`
- Modify: `helm/rhbk/values-site-b.yaml`

**Interfaces:**
- Consumes: Keycloak CR `metadata.name: keycloak` → Operator Service name `keycloak-service` (RHBK/Keycloak Operator default)
- Produces: Route host from `.Values.expose.host`; must match `helm/edge-proxy` backends `siteA/B.keycloak` pattern `keycloak.REPLACE_ME_SITE_*_ROUTE_SUFFIX`

- [ ] **Step 1: Write failing verification**

```bash
helm template rhbk helm/rhbk/ -f helm/rhbk/values.yaml -f helm/rhbk/values-site-a.yaml | grep -c "kind: Route" || true
```
Expected before: `0`. Desired after: `1`.

- [ ] **Step 2: Add `expose` to values**

Append to `helm/rhbk/values.yaml`:
```yaml
# ── Exposición en el spoke (para edge-proxy ExternalName) ─────
# hostname.proxy sigue siendo el issuer del hub; esta Route es el
# hostname local que resuelve el router de hub-c vía DNS.
expose:
  host: "keycloak.REPLACE_ME_SITE_ROUTE_SUFFIX"   # override en values-site-*.yaml
  tlsTermination: reencrypt
```

Replace contents of `helm/rhbk/values-site-a.yaml` with:
```yaml
# Override mínimo para site-a
db:
  host: "REPLACE_ME_POSTGRES_HOST_SITE_A"   # ej: postgres.site-a.example.com
expose:
  host: "keycloak.REPLACE_ME_SITE_A_ROUTE_SUFFIX"   # ej: keycloak.apps.site-a.example.com
```

Replace contents of `helm/rhbk/values-site-b.yaml` with:
```yaml
# Override mínimo para site-b
db:
  host: "REPLACE_ME_POSTGRES_HOST_SITE_B"   # ej: postgres.site-b.example.com
expose:
  host: "keycloak.REPLACE_ME_SITE_B_ROUTE_SUFFIX"   # ej: keycloak.apps.site-b.example.com
```

- [ ] **Step 3: Create Route template**

Create `helm/rhbk/templates/route.yaml`:
```yaml
apiVersion: route.openshift.io/v1
kind: Route
metadata:
  name: keycloak
  namespace: {{ .Values.namespace }}
  labels:
    {{- include "rhbk.labels" . | nindent 4 }}
  annotations:
    argocd.argoproj.io/sync-wave: "3"
spec:
  host: {{ .Values.expose.host | quote }}
  to:
    kind: Service
    name: keycloak-service
    weight: 100
  port:
    targetPort: https
  tls:
    termination: {{ .Values.expose.tlsTermination }}
    insecureEdgeTerminationPolicy: Redirect
  wildcardPolicy: None
```

Note: If `helm template` / Operator docs show a different Service name than `keycloak-service`, fix the `to.name` to match before committing. Do not invent alternate names without evidence from RHBK 26 Keycloak Operator docs or a live cluster.

- [ ] **Step 4: Verify**

```bash
helm template rhbk helm/rhbk/ -f helm/rhbk/values.yaml -f helm/rhbk/values-site-a.yaml | grep -A20 "kind: Route"
# Expected: host keycloak.REPLACE_ME_SITE_A_ROUTE_SUFFIX, to.name keycloak-service

helm template rhbk helm/rhbk/ -f helm/rhbk/values.yaml -f helm/rhbk/values-site-a.yaml | grep -A5 "kind: Keycloak" | head -20
# Expected: ingress.enabled still false (from keycloak.yaml)
```

Confirm Keycloak CR still has `ingress.enabled: false` (no change required to `keycloak.yaml` if already false).

- [ ] **Step 5: Commit**

```bash
git add helm/rhbk/templates/route.yaml helm/rhbk/values.yaml helm/rhbk/values-site-a.yaml helm/rhbk/values-site-b.yaml
git commit -m "$(cat <<'EOF'
feat: expose Keycloak on spokes via OCP Route

Align site Route hosts with edge-proxy backends while keeping hub issuer hostname.
EOF
)"
```

---

### Task 4: client-app authServerUrl placeholder

**Files:**
- Modify: `helm/client-app/values.yaml`

**Interfaces:**
- Consumes: hub Keycloak proxy hostname pattern `keycloak.REPLACE_ME_HUB_ROUTE_SUFFIX`
- Produces: `oidc.authServerUrl` catchable by runbook `grep REPLACE_ME`

- [ ] **Step 1: Write failing verification**

```bash
grep -n "authServerUrl" helm/client-app/values.yaml
grep "authServerUrl" helm/client-app/values.yaml | grep -c "REPLACE_ME" || true
```
Expected before: `REPLACE_ME` count `0`. Desired after: `1`.

- [ ] **Step 2: Update value**

Change `oidc.authServerUrl` to:
```yaml
  authServerUrl: "https://keycloak.REPLACE_ME_HUB_ROUTE_SUFFIX/realms/datagrid"
```
Keep the TODO comment above it, updated to say it must match `helm/edge-proxy` `proxy.keycloak` / `helm/rhbk` `hostname.proxy`.

- [ ] **Step 3: Verify**

```bash
grep "REPLACE_ME_HUB_ROUTE_SUFFIX" helm/client-app/values.yaml
# Expected: line with authServerUrl
```

- [ ] **Step 4: Commit**

```bash
git add helm/client-app/values.yaml
git commit -m "$(cat <<'EOF'
fix: make client-app OIDC URL a REPLACE_ME placeholder

Ensure the install grep checklist catches the hub Keycloak issuer URL.
EOF
)"
```

---

### Task 5: Deprecate Placement AppSets + GitOpsCluster note

**Files:**
- Modify: `clusters/hub-c/gitops/applicationsets/datagrid-appset.yaml`
- Modify: `clusters/hub-c/gitops/applicationsets/rhbk-appset.yaml`
- Modify: `clusters/hub-c/gitops/applicationsets/client-app-appset.yaml`
- Modify: `clusters/hub-c/gitops/applicationsets/edge-proxy-app.yaml`
- Modify: `clusters/hub-c/gitops/gitopscluster.yaml`

**Interfaces:**
- Consumes: none
- Produces: files that clearly say do not apply; entrypoint is `applicationset-instance.yaml`

- [ ] **Step 1: Prepend DEPRECATED header to each ApplicationSet**

Add as the first lines of each of the four AppSet files:
```yaml
# DEPRECATED — do not apply.
# Current install entrypoint: applicationset-instance.yaml (see docs/03-runbook-install.md)
# This Placement/clusterDecisionResource path collides with Application names from the list generator.
```

- [ ] **Step 2: Update gitopscluster.yaml header**

Replace/extend the top comment block to:
```yaml
# DEPRECATED for the current install path — do not apply with applicationset-instance.yaml.
# This GitOpsCluster is only useful with clusters/hub-c/gitops/applicationsets/*
# (ACM Placement + clusterDecisionResource). See docs/03-runbook-install.md Option A note.
#
# Prerequisito (si se reactiva este path): Placement active-datagrid-sites en openshift-gitops
# (creado por helm/acm-governance) y ACM–GitOps addon habilitado.
```

- [ ] **Step 3: Verify**

```bash
grep -l "DEPRECATED" clusters/hub-c/gitops/applicationsets/*.yaml clusters/hub-c/gitops/gitopscluster.yaml | wc -l
# Expected: 5
```

- [ ] **Step 4: Commit**

```bash
git add clusters/hub-c/gitops/applicationsets/ clusters/hub-c/gitops/gitopscluster.yaml
git commit -m "$(cat <<'EOF'
docs: deprecate Placement ApplicationSets and GitOpsCluster path

Point installers at applicationset-instance.yaml as the sole entrypoint.
EOF
)"
```

---

### Task 6: Rewrite install runbook

**Files:**
- Modify: `docs/03-runbook-install.md`

**Interfaces:**
- Consumes: Task 1 bootstrap flags; Task 2 Helm-only OLM; Task 3 expose.host; Task 4 authServerUrl; Task 5 deprecation
- Produces: runbook that matches the approved design spec

- [ ] **Step 1: Replace runbook content**

Rewrite `docs/03-runbook-install.md` to include at least:

1. **Resumen 3 pasos** (edit values → bootstrap → `oc apply -f applicationset-instance.yaml`)
2. **Prerequisitos:** Postgres reachable per site; DNS for spoke Route hosts resolvable from hub; three OCP contexts
3. **Paso 1 table** including:
   - existing REPLACE_ME files
   - `helm/client-app/values.yaml` → `oidc.authServerUrl`
   - `helm/rhbk/values-site-*.yaml` → `db.host` + `expose.host`
   - note: `CHANGE_ME_CLIENTAPP_PASSWORD` must match Data Grid `credentials.clientApp` and client-app secret
4. **grep** command unchanged in spirit
5. **Paso 2a ACM** two-phase:
   ```bash
   helm install acm-bootstrap helm/acm-bootstrap/ --create-namespace -n open-cluster-management
   # approve InstallPlan (Manual)
   oc -n open-cluster-management wait csv --all --for=jsonpath='{.status.phase}'=Succeeded --timeout=15m
   helm upgrade acm-bootstrap helm/acm-bootstrap/ -n open-cluster-management --set hub.createMultiClusterHub=true
   oc -n open-cluster-management wait multiclusterhub/multiclusterhub --for=jsonpath='{.status.phase}'=Running --timeout=20m
   ```
6. **Paso 2b GitOps** Subscription (unchanged channel discovery)
7. **Paso 2c:** Option B (argocd CLI) as **primary**. Option A ACM: mark “not used with applicationset-instance.yaml; requires deprecated Placement AppSets”
8. **Paso 3:** apply `applicationset-instance.yaml`; note sync-wave on Applications is orientative only under automated sync
9. **InstallPlans:** poll after site apps exist:
   ```bash
   for CTX in site-a-context site-b-context; do
     for NS in datagrid keycloak; do
       oc --context=$CTX -n $NS wait installplan --all --for=condition=Installed --timeout=1s 2>/dev/null || true
       for i in $(seq 1 60); do
         PLAN=$(oc --context=$CTX -n $NS get installplan -o name 2>/dev/null | head -1)
         [ -n "$PLAN" ] && break
         sleep 10
       done
       [ -n "$PLAN" ] && oc --context=$CTX -n $NS patch "$PLAN" --type merge -p '{"spec":{"approved":true}}'
     done
   done
   ```
10. **Health gates** before curls: wait CSV/Infinispan/Keycloak ready; then curl hub proxy hosts

Do not instruct applying anything under `clusters/hub-c/gitops/applicationsets/`.

- [ ] **Step 2: Sanity grep**

```bash
grep -n "createMultiClusterHub\|DEPRECATED\|authServerUrl\|expose.host\|applicationset-instance" docs/03-runbook-install.md
grep -n "haproxytech\|extra/services.yaml\|después del wave 1" docs/03-runbook-install.md || true
```
Expected: first command hits new content; second finds nothing (or only historical negation).

- [ ] **Step 3: Commit**

```bash
git add docs/03-runbook-install.md
git commit -m "$(cat <<'EOF'
docs: rewrite install runbook for two-phase ACM and Helm OLM

Align bootstrap, InstallPlan polling, and Paso 1 checklist with the install-fixes spec.
EOF
)"
```

---

### Task 7: README + docs 00/04/06 alignment

**Files:**
- Modify: `README.md`
- Modify: `docs/00-executive-summary.md`
- Modify: `docs/04-runbook-weights.md`
- Modify: `docs/06-risks-day2.md`

**Interfaces:**
- Consumes: edge = OCP Router + ExternalName (`helm/edge-proxy`); entrypoint = `applicationset-instance.yaml`
- Produces: no install docs that prescribe community HAProxy as current edge

- [ ] **Step 1: Update README tree and support notice**

Replace the repository tree with Helm-centric layout, e.g.:
```
datagrid-ha/
├── applicationset-instance.yaml   # ÚNICO entrypoint GitOps
├── clusters/hub-c/gitops/         # DEPRECATED Placement AppSets (no aplicar)
├── helm/
│   ├── acm-bootstrap/
│   ├── acm-governance/
│   ├── datagrid/
│   ├── rhbk/
│   ├── edge-proxy/                # OCP Routes + ExternalName (Router nativo)
│   └── client-app/
└── docs/
```

Change the support warning from community HAProxy to: edge uses OpenShift Router (supported); note that `helm/edge-proxy/extra/` and Placement AppSets are deprecated/reference only.

- [ ] **Step 2: Patch executive summary**

In `docs/00-executive-summary.md`:
- Edge balancer decision → OpenShift Router (Routes + alternateBackends), not `haproxytech/haproxy-ingress`
- Diagram labels: ACM 2.15, DG 8.6, RHBK 26, edge = OCP Router (not community HAProxy / MetalLB as required)
- Keep MetalLB as optional future VIP note if present, but not as required for current Helm path

- [ ] **Step 3: Rewrite weights runbook to values.yaml**

Replace references to `helm/edge-proxy/extra/services.yaml` / `haproxy.org/server-weight` with:
- Edit `helm/edge-proxy/values.yaml` → `backends.siteA.weight` / `backends.siteB.weight`
- Commit/push; Argo syncs Application `edge-proxy`
- Verify via `oc -n edge-proxy get route keycloak -o yaml` (weights on `to` / `alternateBackends`)

- [ ] **Step 4: Reframe risks day-2 support table**

In `docs/06-risks-day2.md` “Componentes fuera del catálogo”:
- Remove or strike `haproxytech/haproxy-ingress` as current edge
- State current edge is OpenShift Router (supported); residual risk = hub-c SPOF (keep R-01)
- Mention deprecated `helm/edge-proxy/extra/` must not be applied

- [ ] **Step 5: Verify**

```bash
grep -R "haproxytech/haproxy-ingress" README.md docs/00-executive-summary.md docs/03-runbook-install.md docs/04-runbook-weights.md docs/06-risks-day2.md || true
# Expected: no hits presenting it as the active edge (mentions as deprecated/historical OK if clearly labeled)

grep -n "applicationset-instance\|backends.siteA.weight\|createMultiClusterHub" README.md docs/03-runbook-install.md docs/04-runbook-weights.md
```

- [ ] **Step 6: Commit**

```bash
git add README.md docs/00-executive-summary.md docs/04-runbook-weights.md docs/06-risks-day2.md
git commit -m "$(cat <<'EOF'
docs: align README and day-2 docs with OCP Router edge

Document the Helm entrypoint and weight changes via edge-proxy values.
EOF
)"
```

---

## Plan self-review

| Spec requirement | Task |
|------------------|------|
| Gate MultiClusterHub | Task 1 |
| Remove operator Policy (Helm-only OLM) | Task 2 |
| Keycloak spoke Route + expose.host | Task 3 |
| authServerUrl REPLACE_ME | Task 4 |
| Deprecate Placement AppSets / GitOpsCluster | Task 5 |
| Runbook rewrite (bootstrap, InstallPlans, waves, prereqs) | Task 6 |
| README + 00/04/06 minimal | Task 7 |
| No delete base/overlays | Honored (no task deletes them) |
| No Progressive Sync / Sealed Secrets / docs/05 rewrite | Out of plan |

No TBD/placeholder steps; Helm value and template names consistent (`hub.createMultiClusterHub`, `expose.host`, `keycloak-service`).
