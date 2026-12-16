# Runbook de Instalación — Data Grid HA (OCP 4.22)

## Resumen en 3 pasos

```
Paso 1 — Editar values (5 min)        → hostnames, passwords, DB hosts
Paso 2 — Bootstrap (ACM + GitOps)     → hub-c + registrar clusters en Argo CD
Paso 3 — oc apply -f applicationset-instance.yaml   → Argo CD despliega todo
```

**Entrypoint GitOps único:** `applicationset-instance.yaml`.  
No aplicar `clusters/hub-c/gitops/applicationsets/*` (DEPRECATED).

---

## Prerequisitos

- Tres clusters OCP 4.22 con contexts `hub-c` / `site-a-context` / `site-b-context`
- **PostgreSQL alcanzable por sitio** (hosts que irán en `helm/rhbk/values-site-*.yaml`)
- DNS de los hostnames de Route de site-a/b **resoluble desde los pods del router de hub-c** (edge-proxy usa ExternalName → Routes de spoke)
- `helm`, `oc`, y (para Opción B) `argocd` CLI

---

## Paso 1 — Editar los values

Reemplazar todos los `REPLACE_ME_*` y `CHANGE_ME_*` en estos archivos:

| Archivo | Qué editar |
|---------|-----------|
| `helm/acm-governance/values.yaml` | Nombres reales de los ManagedClusters |
| `helm/edge-proxy/values.yaml` | Hostnames del proxy (hub) y backends (site-a/b) |
| `helm/datagrid/values.yaml` | Passwords de Data Grid |
| `helm/datagrid/values-site-a.yaml` | `expose.host` → Route suffix de site-a |
| `helm/datagrid/values-site-b.yaml` | `expose.host` → Route suffix de site-b |
| `helm/rhbk/values.yaml` | `hostname.proxy`, `hostname.admin`, password DB, secrets OIDC |
| `helm/rhbk/values-site-a.yaml` | `db.host` + `expose.host` (Route Keycloak en site-a) |
| `helm/rhbk/values-site-b.yaml` | `db.host` + `expose.host` (Route Keycloak en site-b) |
| `helm/client-app/values.yaml` | `oidc.authServerUrl` (issuer del hub) |
| `helm/client-app/values-site-a.yaml` | `route.host` → hostname app en site-a |
| `helm/client-app/values-site-b.yaml` | `route.host` → hostname app en site-b |
| `applicationset-instance.yaml` | `REPLACE_ME_SITE_A_SERVER` y `REPLACE_ME_SITE_B_SERVER` |

**Alineación de passwords:** `CHANGE_ME_CLIENTAPP_PASSWORD` debe ser el mismo en:

- `helm/datagrid/values.yaml` → `credentials.clientApp`
- `helm/client-app/templates/secrets.yaml` (placeholder) / valor real del secret Hot Rod

```bash
# Verificar que no queden placeholders
grep -r "REPLACE_ME\|CHANGE_ME" --include="*.yaml" . | grep -v "^Binary"
```

Hacer push:
```bash
git add -A && git commit -m "config: set real values" && git push origin main
```

---

## Paso 2 — Bootstrap

### 2a. Instalar ACM en hub-c (dos fases)

```bash
oc login https://api.MI-HUB.example.com:6443

# Fase 1 — Subscription solamente (sin MultiClusterHub)
helm install acm-bootstrap helm/acm-bootstrap/ \
  --create-namespace -n open-cluster-management

# Aprobar InstallPlan (Manual)
sleep 30 && PLAN=$(oc -n open-cluster-management get installplan -o name | head -1) \
  && oc -n open-cluster-management patch "$PLAN" --type merge -p '{"spec":{"approved":true}}'

# Esperar CSV Succeeded (~5-15 min)
oc -n open-cluster-management wait csv --all \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=15m

# Fase 2 — crear MultiClusterHub ahora que el CRD existe
helm upgrade acm-bootstrap helm/acm-bootstrap/ \
  -n open-cluster-management \
  --set hub.createMultiClusterHub=true

oc -n open-cluster-management wait multiclusterhub/multiclusterhub \
  --for=jsonpath='{.status.phase}'=Running --timeout=20m
```

### 2b. Instalar OpenShift GitOps en hub-c

```bash
# Verificar canal disponible en OCP 4.22
oc get packagemanifest gitops-operator -n openshift-marketplace \
  -o jsonpath='{range .status.channels[*]}{.name}{"\n"}{end}'

# Instalar (reemplazar <canal> con el resultado de arriba, ej: gitops-1.19)
oc apply -f - <<EOF
apiVersion: operators.coreos.com/v1alpha1
kind: Subscription
metadata:
  name: openshift-gitops-operator
  namespace: openshift-operators
spec:
  channel: <canal>
  name: openshift-gitops-operator
  source: redhat-operators
  sourceNamespace: openshift-marketplace
  installPlanApproval: Automatic
EOF
```

### 2c. Registrar site-a y site-b en Argo CD

**Opción B — argocd CLI (recomendada / path actual):**

```bash
ARGOCD_URL=$(oc -n openshift-gitops get route openshift-gitops-server -o jsonpath='{.spec.host}')
argocd login $ARGOCD_URL --sso --grpc-web

argocd cluster add site-a-context --name site-a
argocd cluster add site-b-context --name site-b

# Obtener las URLs registradas (para applicationset-instance.yaml)
argocd cluster list
```

Copiar las Server URLs del output y pegarlas en `applicationset-instance.yaml` →
`REPLACE_ME_SITE_A_SERVER` y `REPLACE_ME_SITE_B_SERVER`. Luego hacer push.

**Opción A — ACM + GitOpsCluster:** no usar con `applicationset-instance.yaml`.  
Requiere los ApplicationSets DEPRECATED en `clusters/hub-c/gitops/applicationsets/` y colisiona con los nombres de Application del list generator.

---

## Paso 3 — Aplicar el ApplicationSet (1 comando)

```bash
oc apply -f applicationset-instance.yaml
```

Argo CD crea estas Applications (el orden de `sync-wave` en metadata de Application es
**orientativo**: con `syncPolicy.automated` cada Application sincroniza de forma independiente;
las waves dentro de un mismo chart Helm sí ordenan recursos):

| Wave (meta) | Qué | Dónde |
|-------------|-----|-------|
| 1 | `acm-governance` (ManagedClusters, Placements) | hub-c |
| 2 | `datagrid-site-a`, `datagrid-site-b` | site-a, site-b |
| 3 | `rhbk-site-a`, `rhbk-site-b` | site-a, site-b |
| 4 | `edge-proxy` (OCP Routes 50/50) | hub-c |
| 5 | `client-app-site-a`, `client-app-site-b` | site-a, site-b |

```bash
# Monitorear el despliegue
watch oc -n openshift-gitops get application
```

---

## Aprobar InstallPlans OLM en site-a y site-b

Data Grid y RHBK tienen `installPlanApproval: Manual` en los charts Helm.
Aprobar **después** de que existan las Applications de sitio y aparezcan los InstallPlans
(no inmediatamente tras crear el ApplicationSet):

```bash
for CTX in site-a-context site-b-context; do
  for NS in datagrid keycloak; do
    PLAN=""
    for i in $(seq 1 60); do
      PLAN=$(oc --context=$CTX -n $NS get installplan -o name 2>/dev/null | head -1)
      [ -n "$PLAN" ] && break
      sleep 10
    done
    [ -n "$PLAN" ] && oc --context=$CTX -n $NS patch "$PLAN" \
      --type merge -p '{"spec":{"approved":true}}'
  done
done
```

---

## Health gates antes de probar el edge

```bash
# Operators CSV Succeeded (en cada spoke)
for CTX in site-a-context site-b-context; do
  oc --context=$CTX -n datagrid get csv
  oc --context=$CTX -n keycloak get csv
done

# Data Grid / Keycloak listos (ajustar nombres si el status difiere)
# oc --context=site-a-context -n datagrid get infinispan
# oc --context=site-a-context -n keycloak get keycloak

# Test rápido vía proxy del hub (cuando Synced/Healthy)
curl -sk https://keycloak.MI-HUB.example.com/health/ready
curl -sk https://datagrid.MI-HUB.example.com/rest/v2/cache-managers/default/health/status
```
