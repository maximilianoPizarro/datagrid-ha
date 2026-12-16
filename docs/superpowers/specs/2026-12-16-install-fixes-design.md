# Design: Fix install path (Data Grid HA)

**Date:** 2026-12-16  
**Status:** Approved (user)  
**Scope:** Surgical fix of critical install blockers + runbook/README alignment

## Problem

Following `docs/03-runbook-install.md` fails or leaves the stack unusable due to:

1. ACM bootstrap applying `MultiClusterHub` before the CRD exists
2. Keycloak with no spoke Route while edge-proxy backends expect Route hostnames
3. Dual GitOps entrypoints (`applicationset-instance.yaml` vs ACM Placement AppSets)
4. Misleading Application-level sync waves and wrong InstallPlan approval timing
5. Double ownership of OLM Subscriptions (ACM Policy enforce + Helm charts)
6. Incomplete Paso 1 checklist (`authServerUrl`, Postgres prereq, password alignment)
7. Stale README / partial docs (HAProxy, kustomize tree) vs Helm-first repo

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| GitOps entrypoint | **A** — only `applicationset-instance.yaml` |
| OLM on spokes | **A** — Helm only (`helm/datagrid`, `helm/rhbk`) |
| Keycloak exposure | **A** — OCP Route template in RHBK chart; CR keeps `ingress.enabled: false` + hub issuer hostname |
| Legacy paths | **A** — deprecate in place (headers + docs); do not delete `base/`/`overlays/`/Placement AppSets in this change |
| Approach | **1** — surgical charts + runbook/README; minimal edits to docs 00/04/06 where they contradict Helm/Routes |

## Goals

- A first-time installer can complete bootstrap → AppSet → operators → workloads without hitting the known blockers
- One documented source of truth for GitOps apply
- Keycloak reachable from hub edge-proxy via spoke Routes
- InstallPlan approval steps match when Subscriptions actually appear

## Non-goals

- Deleting `base/`, `overlays/`, or Placement AppSets from the tree
- Argo CD Progressive Sync / true cross-Application ordering
- Sealed Secrets / External Secrets migration
- Full rewrite of HA test plan (`docs/05`)
- Changing Data Grid xsite design or client-app image beyond values placeholders

## Design

### 1. GitOps entrypoint

- **Authoritative:** `applicationset-instance.yaml` (list generator + `REPLACE_ME_SITE_*_SERVER`)
- Add `DEPRECATED — do not apply; use applicationset-instance.yaml` headers to:
  - `clusters/hub-c/gitops/applicationsets/*.yaml`
  - Note on `clusters/hub-c/gitops/gitopscluster.yaml` that Option A ACM+Placement is not the current install path
- Runbook Option B (argocd CLI cluster add) is the primary spoke registration path; Option A marked “not used with this entrypoint”

### 2. ACM bootstrap (two-phase)

Split so Helm never creates `MultiClusterHub` before the CRD exists:

- Keep NS + OperatorGroup + Subscription in the chart always
- Gate `MultiClusterHub` behind Helm value, e.g. `hub.createMultiClusterHub: false` (default)
- Runbook sequence:
  1. `helm install acm-bootstrap ...`
  2. Approve InstallPlan (Manual)
  3. Wait CSV `Succeeded`
  4. `helm upgrade ... --set hub.createMultiClusterHub=true`
  5. Wait MultiClusterHub `Running`

### 3. OLM ownership on spokes

- Helm charts remain the only creators of OperatorGroup + Subscription for Data Grid and RHBK
- **Remove** from `helm/acm-governance` the Policy `install-datagrid-rhbk-operators`, its PlacementBinding, and PolicySet (do not leave a disabled enforce Policy in-tree)
- Keep Placement / ClusterSet / ManagedCluster resources in acm-governance for a possible future ACM path; they must not install operators in this design

### 4. Keycloak spoke Route

- Add `helm/rhbk/templates/route.yaml` (TLS reencrypt) targeting the Keycloak service created by the Operator
- Site host from values, e.g. `expose.host` in `values-site-a.yaml` / `values-site-b.yaml`, matching `helm/edge-proxy` `backends.siteA/B.keycloak`
- Keycloak CR:
  - `ingress.enabled: false` (unchanged)
  - `hostname.proxy` / `hostname.admin` remain hub-facing issuer hostnames (`REPLACE_ME_HUB_ROUTE_SUFFIX`)
- Document that DNS for spoke Route hosts must resolve from hub router pods

### 5. client-app / Paso 1 completeness

- Change `oidc.authServerUrl` default to use `REPLACE_ME_HUB_ROUTE_SUFFIX` (or equivalent) so the runbook `grep` catches it
- Runbook Paso 1 table: add authServerUrl, Postgres-must-exist prereq, note that `CHANGE_ME_CLIENTAPP_PASSWORD` must match Data Grid `credentials.clientApp`

### 6. Sync waves and InstallPlans (docs + ops truth)

- Document that `argocd.argoproj.io/sync-wave` on Application metadata does **not** order across Applications under automated sync; waves inside a single Helm release still apply
- InstallPlan section: poll until InstallPlans exist in `datagrid` / `keycloak` on each spoke **after** site Applications have synced Subscriptions; then approve
- Add brief health gates before trusting edge curls (CSV Succeeded, Infinispan/Keycloak ready)

### 7. Documentation updates (minimal)

| Doc | Change |
|-----|--------|
| `docs/03-runbook-install.md` | Full rewrite of steps per above |
| `README.md` | Helm tree, single entrypoint, OCP Routes (not community HAProxy) as edge |
| `docs/00-executive-summary.md` | Align edge description / versions if clearly wrong |
| `docs/04-runbook-weights.md` | Point weight changes to `helm/edge-proxy/values.yaml` |
| `docs/06-risks-day2.md` | Drop or reframe unsupported HAProxy risk if edge is OCP Router; keep single-hub SPOF |

## Verification (implementation)

- `grep -r "REPLACE_ME\|CHANGE_ME" --include="*.yaml"` still meaningful after authServerUrl fix
- Helm template dry-run mentally / `helm template` for acm-bootstrap (MCH absent when flag false; present when true)
- `helm template` rhbk includes Route with site host
- acm-governance render has no enforcing operator Subscription Policy (or Policy disabled)
- Runbook does not instruct applying Placement AppSets or creating MCH before CSV

## Risks

- Keycloak Operator service name may differ by version — Route target must match actual Service name/labels (verify against RHBK 26 defaults during implementation)
- Disabling ACM operator Policy may surprise users who expected governance-driven OLM; mitigate with runbook note
- Deprecated files left in tree may still be applied by mistake — headers + README must be explicit
