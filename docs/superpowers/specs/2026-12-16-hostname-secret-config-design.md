# Design: Hostnames from Secret + simpler Paso 1

**Date:** 2026-12-16  
**Status:** Approved (user)  
**Related:** install-fixes (complete); simplifies Paso 1 of `docs/03-runbook-install.md`

## Problem

Paso 1 requires editing ~12 YAML files with repeated `REPLACE_ME_*` route suffixes across edge-proxy, datagrid, rhbk, and client-app. Operators also need clear per-site traffic control (active/passive) and a way to declare shared ConfigMaps/PVCs on both sites without inventing cross-site data replication.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| Hostname source | Helm `lookup` of a Secret’s data (from `stringData` at create time) |
| Secret placement | **A** — same Secret name on hub-c, site-a, and site-b |
| Active/passive | **A** — edge weights only (`0` / `100` in edge-proxy) |
| Shared ConfigMap/PVC | **A** — same manifests applied on both sites; **no** PVC data sync |
| Umbrella / app-of-apps mega-refactor | Deferred; keep `applicationset-instance.yaml` + per-component charts |
| Passwords / OIDC secrets | Unchanged (`CHANGE_ME_*` / existing credential Secrets) |

## Goals

- Paso 1 becomes: edit one Secret manifest → `oc apply` on three clusters
- Helm templates compose hostnames from Secret keys (no per-file route suffix edits)
- Active/passive remains weight-based (existing weights runbook)
- Optional shared site resources (ConfigMap/PVC specs) deploy identically on site-a and site-b

## Non-goals

- VolSync / PVC data replication between sites
- `site-*-enabled` flags that prune Argo Applications
- Full umbrella chart or single Helm release across clusters
- Moving passwords into the hostname Secret
- Changing Data Grid xsite strategy

## Design

### 1. Config Secret

**Name:** `datagrid-ha-config`  
**Namespace:** configurable, default `datagrid-ha-system` (create Namespace in the same manifest)  
**Repo path:** `config/datagrid-ha-config.secret.yaml` (template with example values; not committed with production secrets)

Example keys (`stringData` → stored as `data` base64):

| Key | Used for |
|-----|----------|
| `hub-route-suffix` | Hub proxy hosts (`keycloak.`, `datagrid.`, `app.` + suffix) |
| `site-a-route-suffix` | Spoke Routes and edge-proxy backends for site-a |
| `site-b-route-suffix` | Spoke Routes and edge-proxy backends for site-b |
| `site-a-cluster-name` | ACM ManagedCluster name (acm-governance) |
| `site-b-cluster-name` | ACM ManagedCluster name |
| `postgres-host-site-a` | RHBK `db.host` on site-a |
| `postgres-host-site-b` | RHBK `db.host` on site-b |

Optional later (out of this change): weight keys. Active/passive stays in `helm/edge-proxy/values.yaml` for now.

### 2. Helm lookup helpers

Each chart that needs hostnames gains:

- `values.yaml`: `config.secretName`, `config.secretNamespace`
- `_helpers.tpl`: helper that `lookup "v1" "Secret" ns name`, then `b64dec` keys

Patterns:

- Hub issuer: `keycloak.{{ hub-route-suffix }}`
- Site expose: `datagrid.{{ site-*-route-suffix }}` / `keycloak.{{ site-*-route-suffix }}`
- Edge-proxy: build `proxy.*` and `backends.siteA/B.*` from the three suffixes
- Client-app: `authServerUrl` from hub suffix
- acm-governance: cluster names from Secret keys
- rhbk site: `db.host` from `postgres-host-site-*`

**Site identity:** ApplicationSet already passes site via `values-{{.site}}.yaml`. That file sets `config.site: site-a|site-b` so helpers pick the correct suffix/postgres key without duplicating host strings.

**Argo CD / dry-run:** charts already use `SkipDryRunOnMissingResource=true`. Document that Secret must exist **before** first sync; empty `lookup` must fail loudly (Helm `required` / `fail`) rather than emit empty hosts.

### 3. Charts in scope

| Chart | Change |
|-------|--------|
| `helm/edge-proxy` | Compose all REPLACE_ME hosts from Secret (hub runs lookup locally) |
| `helm/datagrid` | `expose.host` from site suffix |
| `helm/rhbk` | `hostname.*` from hub suffix; `expose.host` + `db.host` from site keys |
| `helm/client-app` | `authServerUrl` + `route.host` from Secret |
| `helm/acm-governance` | ManagedCluster names from Secret |

Remove obsolete `REPLACE_ME_*_ROUTE_SUFFIX` from those values files (keep credential `CHANGE_ME_*`).

### 4. Shared ConfigMap / PVC (optional slice)

Add `helm/site-shared/` (or templates under a small chart) containing example ConfigMap + PVC specs, deployed by ApplicationSet to **both** site-a and site-b with the same path/values.

- Operators can add more objects there; both sites get the same declaration
- PVC binds local storage per cluster; data is **not** copied on failover
- Active/passive failover = drain traffic via weights; shared objects already present on the standby site

Wire into `applicationset-instance.yaml` as `site-shared-site-a` / `site-shared-site-b` (sync wave with other site apps, e.g. wave 2).

### 5. App-of-apps / entrypoint

Keep **`applicationset-instance.yaml`** as the single apply entrypoint (already “one root” behavior). No second ApplicationSet system.

`REPLACE_ME_SITE_*_SERVER` in that file remains for Argo cluster API URLs (cannot come from spoke Secrets until clusters are registered). Document as Paso 2c leftover, not Paso 1 hostnames.

### 6. Runbook Paso 1 rewrite

```
1. Edit config/datagrid-ha-config.secret.yaml
2. oc apply -f config/datagrid-ha-config.secret.yaml  # on hub, site-a, site-b
3. Confirm: oc get secret datagrid-ha-config -n datagrid-ha-system
4. Still set CHANGE_ME passwords in helm/*/values (credentials only)
5. applicationset-instance.yaml server URLs after argocd cluster add
```

Drop the 12-row hostname file table.

### 7. Active/passive ops

Unchanged mechanism: `docs/04-runbook-weights.md` → `backends.siteA/B.weight`.  
Clarify in runbook: “apagar sitio” = weight 0 (traffic); workloads and shared CM/PVC remain.

## Verification

- `helm template` with `--dry-run=server` or documented live-cluster test: after Secret exists, hosts render non-empty
- Without Secret: template fails (no empty hostname Routes)
- `grep REPLACE_ME_.*ROUTE_SUFFIX` in helm values → zero hits
- `oc apply` Secret manifest is valid YAML
- site-shared chart templates both sites identically
- Runbook Paso 1 ≤ ~10 lines of procedure

## Risks

| Risk | Mitigation |
|------|------------|
| Argo Helm dry-run / lookup empty | Pre-create Secret; fail if missing; SkipDryRun already on |
| Secret drift across 3 clusters | Same manifest file; apply to all three; document checksum/`oc get` check |
| Wrong site key selected | Explicit `config.site` in values-site-*.yaml |
| Operators expect PVC data failover | Document clearly: specs only, not data |
