# Runbook de Instalación — Data Grid HA (OCP 4.22)

## Resumen en 3 pasos

```
Paso 1 — Secret de config + passwords  → 1 Secret en 3 clusters + CHANGE_ME_*
Paso 2 — Bootstrap (ACM + GitOps)      → hub-c + registrar clusters en Argo CD
Paso 3 — oc apply -f applicationset-instance.yaml
```

**Entrypoint GitOps único:** `applicationset-instance.yaml`.

---

## Prerequisitos

- Tres clusters OCP 4.22 con contexts `hub-c` / `site-a-context` / `site-b-context`
- **PostgreSQL por sitio** en namespace conocido `postgres` (Service `postgres` → `postgres.postgres.svc.cluster.local`)
- DNS de los hostnames de Route de site-a/b **resoluble desde los pods del router de hub-c**
- `helm`, `oc`, `argocd` CLI

---

## Paso 1 — Config Secret + credenciales

### 1a. Hostnames / sitios / DB (un solo archivo)

Plantilla versionada: `config/datagrid-ha-config.yaml`.  
Copia local (gitignored): `config/datagrid-ha-config.local.yaml` — **ahí** ponés los valores reales.

```bash
cp config/datagrid-ha-config.yaml config/datagrid-ha-config.local.yaml
# editar config/datagrid-ha-config.local.yaml
```

| Key | Ejemplo |
|-----|---------|
| `hub-route-suffix` | `apps.hub-c.example.com` |
| `site-a-route-suffix` / `site-b-route-suffix` | `apps.site-a.example.com` |
| `site-a-cluster-name` / `site-b-cluster-name` | nombres ManagedCluster ACM |
| `postgres-host-site-a` / `postgres-host-site-b` | `postgres.postgres.svc.cluster.local` (ns conocido: `postgres`) |

Aplicar **en los tres clusters** (el Secret debe existir **antes** del sync de Argo):

```bash
for CTX in hub-c site-a-context site-b-context; do
  oc --context=$CTX apply -f config/datagrid-ha-config.local.yaml
  oc --context=$CTX -n datagrid-ha-system get secret datagrid-ha-config
done
```

Los charts componen hostnames con Helm `lookup` sobre ese Secret.

### 1b. Passwords (siguen en values)

Reemplazar `CHANGE_ME_*` en:

- `helm/datagrid/values.yaml` (incl. `credentials.clientApp`)
- `helm/rhbk/values.yaml` (DB + OIDC client secrets)
- `helm/client-app/templates/secrets.yaml` — misma password Hot Rod que DG `clientApp`

```bash
grep -r "CHANGE_ME" --include="*.yaml" helm/ | grep -v "^Binary"
```

### 1c. API servers Argo (después del Paso 2c)

`applicationset-instance.yaml` → `REPLACE_ME_SITE_*_SERVER` (no van en el Secret).

```bash
git add -A && git commit -m "config: set install secret and credentials" && git push origin main
```

**Activo/pasivo:** no se apaga el sitio aquí — usar pesos `0`/`100` en `helm/edge-proxy/values.yaml` ([docs/04-runbook-weights.md](04-runbook-weights.md)). ConfigMaps/PVCs de `helm/site-shared` quedan en ambos sitios (specs iguales; **sin** sync de datos de PVC).

---

## Paso 2 — Bootstrap

### 2a. Instalar ACM en hub-c (dos fases)

```bash
oc login https://api.MI-HUB.example.com:6443

# Fase 1 — Subscription solamente (sin MultiClusterHub)
helm install acm-bootstrap helm/acm-bootstrap/ \
  --create-namespace -n open-cluster-management

# Aprobar InstallPlan ACM (Manual)
sleep 30 && PLAN=$(oc -n open-cluster-management get installplan -o name | head -1) \
  && oc -n open-cluster-management patch "$PLAN" --type merge -p '{"spec":{"approved":true}}'

# Esperar CSV Succeeded (~5-15 min)
oc -n open-cluster-management wait csv --all \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=15m

# Fase 2 — crear MultiClusterHub ahora que el CRD existe
# Lab/OpenTLC: availabilityConfig=Basic (default del chart). Producción: High.
helm upgrade acm-bootstrap helm/acm-bootstrap/ \
  -n open-cluster-management \
  --set hub.createMultiClusterHub=true

# Tras crear el MCH, OLM crea Subscription de multicluster-engine (también Manual).
# Si el MCH queda en Installing con mensaje installPlan MCE, aprobar:
#   oc -n multicluster-engine get installplan
#   oc -n multicluster-engine patch <installplan> --type merge -p '{"spec":{"approved":true}}'
sleep 60
for NS in open-cluster-management multicluster-engine; do
  for PLAN in $(oc -n "$NS" get installplan -o name 2>/dev/null); do
    oc -n "$NS" patch "$PLAN" --type merge -p '{"spec":{"approved":true}}' 2>/dev/null || true
  done
done

# En sandboxes OpenTLC puede tardar 10–20 min (pull de imágenes).
oc -n open-cluster-management wait multiclusterhub/multiclusterhub \
  --for=jsonpath='{.status.phase}'=Running --timeout=25m
```


### 2b. Instalar OpenShift GitOps en hub-c

```bash
# Verificar canal disponible en OCP 4.22
# Packagemanifest: openshift-gitops-operator (no "gitops-operator")
oc get packagemanifest openshift-gitops-operator -n openshift-marketplace \
  -o jsonpath='default={.status.defaultChannel}{"\n"}{range .status.channels[*]}{.name}{"\n"}{end}'

# Canal típico en OCP 4.22: latest o gitops-1.22
oc apply -f - <<EOF
apiVersion: operators.coreos.com/v1alpha1
kind: Subscription
metadata:
  name: openshift-gitops-operator
  namespace: openshift-operators
spec:
  channel: latest
  name: openshift-gitops-operator
  source: redhat-operators
  sourceNamespace: openshift-marketplace
  installPlanApproval: Automatic
EOF
```


### 2c. Registrar site-a y site-b en Argo CD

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
| 1 | `acm-governance` (ManagedClusters, ClusterSet) | hub-c |
| 2 | `site-shared-*`, `datagrid-site-*` | site-a, site-b |
| 3 | `rhbk-site-*` | site-a, site-b |
| 4 | `edge-proxy` (OCP Routes 50/50) | hub-c |
| 5 | `client-app-site-*` | site-a, site-b |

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
