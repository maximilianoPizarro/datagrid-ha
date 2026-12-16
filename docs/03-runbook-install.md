# Runbook de Instalación — Data Grid HA (OCP 4.22)

## Resumen en 3 pasos

```
Paso 1 — Secret de config + passwords  → 1 Secret en 3 clusters + CHANGE_ME_*
Paso 2 — Bootstrap (ACM + GitOps)      → hub-c + registrar en Argo CD y en ACM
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

Los charts pueden componer hostnames con Helm `lookup` sobre ese Secret
(`oc`/`helm` local). **Argo CD no:** el repo-server renderiza sin API al
cluster, así que en GitOps hay que poner `config.useDevDefaults: true` y los
mismos valores en `config.devDefaults` de cada chart (alineados al Secret).

### 1b. GitOps hostnames (Argo no hace `lookup`)

Antes del Paso 3, alinear `config.useDevDefaults: true` y `config.devDefaults`
en los charts con el Secret (el repo-server de Argo no resuelve Helm `lookup`).

En el hub, el Application Controller necesita poder gestionar cluster-scoped
resources (ACM) y crear namespaces/Routes — en lab:

```bash
oc adm policy add-cluster-role-to-user cluster-admin \
  -z openshift-gitops-argocd-application-controller -n openshift-gitops
```

RHBK TLS: el chart `helm/rhbk` crea Issuer + Certificate cert-manager
(`keycloak-tls`) en sync-wave 1. Si el pod arranca antes que el Secret exista,
quedará en `FailedMount` hasta que cert-manager emita (o crear el Secret TLS a mano).
La Route del spoke es **passthrough** (no `reencrypt` sin `destinationCACertificate`).

### 1c. Passwords (siguen en values)

Reemplazar `CHANGE_ME_*` en:

- `helm/datagrid/values.yaml` (incl. `credentials.clientApp`)
- `helm/rhbk/values.yaml` (DB + OIDC client secrets)
- `helm/client-app/templates/secrets.yaml` — misma password Hot Rod que DG `clientApp`

```bash
grep -r "CHANGE_ME" --include="*.yaml" helm/ | grep -v "^Binary"
```

### 1d. API servers Argo (después del Paso 2c)

`applicationset-instance.yaml` → `REPLACE_ME_SITE_*_SERVER` (no van en el Secret).

```bash
git add -A && git commit -m "config: set install secret and credentials" && git push origin main
```

**Activo/pasivo:** no se apaga el sitio aquí — usar pesos `0`/`100` en `helm/edge-proxy/values.yaml` ([docs/04-runbook-weights.md](04-runbook-weights.md)). ConfigMaps/PVCs de `helm/site-shared` quedan en ambos sitios (specs iguales; **sin** sync de datos de PVC).

---

## Paso 2 — Bootstrap

### 2a0. Connectivity Link + OSSM 3 (hub edge Gateway API)

Requerido **antes** de que Argo sincronice `edge-proxy` (HTTPRoute → spoke Routes).

```bash
oc create ns kuadrant-system
oc create ns istio-system
oc create ns istio-cni

# Fase 1 — Subscriptions (CRDs aún no existen)
helm upgrade --install rhcl-bootstrap helm/rhcl-bootstrap/ -n kuadrant-system

# Automatic: OLM aprueba InstallPlans solo
oc -n openshift-operators wait csv/servicemeshoperator3.v3.5.1 \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=15m
oc -n kuadrant-system wait csv --all \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=15m

# Fase 2 — Istio + Kuadrant CRs
helm upgrade rhcl-bootstrap helm/rhcl-bootstrap/ -n kuadrant-system \
  --set ossm.createIstio=true --set kuadrant.createCR=true

oc wait istio/default --for=condition=Ready --timeout=10m
oc wait istiocni/default --for=condition=Ready --timeout=10m
oc wait kuadrant/kuadrant -n kuadrant-system --for=condition=Ready --timeout=5m
oc get gatewayclass istio   # controllerName: istio.io/gateway-controller
```

Lab MVP: Gateway escucha **HTTP :80** (`gateway.tls.enabled: false`). El chart
añade Routes OCP (shim) `app|keycloak|datagrid.<hub>` → Service del Gateway para
reutilizar el DNS `*.apps`. `EnvoyFilter` reescribe el Host al FQDN del spoke.
`DestinationRule` usa `insecureSkipVerify: true` hacia backends passthrough
(certs self-signed de DG/KC).

Cómo encaja el path completo: [07-how-it-works.md](07-how-it-works.md).

Smoke (tras sync de `client-app` + edge):
```bash
HUB_SFX=$(oc -n datagrid-ha-system get secret datagrid-ha-config \
  -o jsonpath='{.data.hub-route-suffix}' | base64 -d)
curl -sk "https://app.${HUB_SFX}/" | grep -o 'datagrid-ha' | head -1
curl -sk "https://datagrid.${HUB_SFX}/rest/v2/cache-managers/default/health/status"
curl -skL -o /dev/null -w "%{http_code}\n" "https://keycloak.${HUB_SFX}/admin/"
# → datagrid-ha / HEALTHY / 200
```

### 2a. Instalar ACM en hub-c (dos fases)

```bash
oc login https://api.MI-HUB.example.com:6443

# Fase 1 — Subscription solamente (sin MultiClusterHub)
helm install acm-bootstrap helm/acm-bootstrap/ \
  --create-namespace -n open-cluster-management

# Esperar CSV Succeeded (~5-15 min; InstallPlan Automatic)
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

Argo CD y ACM son registros **independientes**. Este paso solo habilita destinos
del ApplicationSet; **no** hace aparecer los sitios en la consola ACM.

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

### 2d. Registrar site-a y site-b en ACM (import)

Sin este paso, ACM solo muestra `local-cluster` aunque Argo ya tenga `site-a` /
`site-b`. El chart `acm-governance` (Paso 3) declara `ManagedCluster` +
`ManagedClusterSet` `datagrid-sites`, pero el **join** requiere un
`auto-import-secret` con token/API del spoke.

Hacerlo **antes o justo al aplicar** el ApplicationSet (si GitOps ya creó los
`ManagedCluster`, solo falta el secret de import).

Nombres: los de `site-a-cluster-name` / `site-b-cluster-name` en el Secret
(`site-a` / `site-b` por defecto).

```bash
# Contexto del hub
oc config use-context hub-c

# ClusterSet (si aún no existe; acm-governance también lo crea)
oc apply -f - <<'EOF'
apiVersion: cluster.open-cluster-management.io/v1beta2
kind: ManagedClusterSet
metadata:
  name: datagrid-sites
spec:
  clusterSelector:
    selectorType: ExclusiveClusterSetLabel
EOF

# --- site-a ---
oc apply -f - <<'EOF'
apiVersion: cluster.open-cluster-management.io/v1
kind: ManagedCluster
metadata:
  name: site-a
  labels:
    cloud: auto-detect
    vendor: OpenShift
    cluster.open-cluster-management.io/clusterset: datagrid-sites
    role: active
    site: site-a
    name: site-a
    traffic-weight: "50"
spec:
  hubAcceptsClient: true
  leaseDurationSeconds: 60
EOF
oc create namespace site-a --dry-run=client -o yaml | oc apply -f -

SITE_A_TOKEN=$(oc --context=site-a-context whoami -t)
SITE_A_SERVER=$(oc --context=site-a-context config view --minify -o jsonpath='{.clusters[0].cluster.server}')
oc -n site-a create secret generic auto-import-secret \
  --from-literal=autoImportRetry=5 \
  --from-literal=token="$SITE_A_TOKEN" \
  --from-literal=server="$SITE_A_SERVER" \
  --dry-run=client -o yaml | oc apply -f -

# --- site-b ---
oc apply -f - <<'EOF'
apiVersion: cluster.open-cluster-management.io/v1
kind: ManagedCluster
metadata:
  name: site-b
  labels:
    cloud: auto-detect
    vendor: OpenShift
    cluster.open-cluster-management.io/clusterset: datagrid-sites
    role: active
    site: site-b
    name: site-b
    traffic-weight: "50"
spec:
  hubAcceptsClient: true
  leaseDurationSeconds: 60
EOF
oc create namespace site-b --dry-run=client -o yaml | oc apply -f -

SITE_B_TOKEN=$(oc --context=site-b-context whoami -t)
SITE_B_SERVER=$(oc --context=site-b-context config view --minify -o jsonpath='{.clusters[0].cluster.server}')
oc -n site-b create secret generic auto-import-secret \
  --from-literal=autoImportRetry=5 \
  --from-literal=token="$SITE_B_TOKEN" \
  --from-literal=server="$SITE_B_SERVER" \
  --dry-run=client -o yaml | oc apply -f -

# Esperar join (típicamente < 1 min)
oc get managedcluster
oc wait managedcluster/site-a --for=condition=ManagedClusterJoined=True --timeout=5m
oc wait managedcluster/site-a --for=condition=ManagedClusterConditionAvailable=True --timeout=5m
oc wait managedcluster/site-b --for=condition=ManagedClusterJoined=True --timeout=5m
oc wait managedcluster/site-b --for=condition=ManagedClusterConditionAvailable=True --timeout=5m
```

Alternativa: secret tipo `kubernetes.io/kubeconfig` con key `kubeconfig` (kubeconfig
completo del spoke) en lugar de `token` + `server`.

| Registro | Dónde | Para qué |
|----------|-------|----------|
| `argocd cluster add` (2c) | secrets en `openshift-gitops` | destinos ApplicationSet |
| `ManagedCluster` + `auto-import-secret` (2d) | ns `site-a` / `site-b` en hub | Klusterlet / consola ACM |

---

## Paso 3 — Aplicar el ApplicationSet (1 comando)

Sites: un ApplicationSet por componente (`datagrid-ha-datagrid`, `-rhbk`,
`-client-app`, `-site-shared`) con `clusterDecisionResource` en **generators[0]**
(Placement `active-datagrid-sites`). La consola ACM solo lee ese path para
pintar **Multiple Clusters**. Prerrequisitos: ConfigMap `acm-placement` + RBAC
(chart `acm-governance`); nombres Argo = ManagedCluster (`site-a` / `site-b`).
Usar `destination.name: '{{.name}}'` (no `server`): con cluster-proxy activo,
ACM no mapea la URL del API y deja Multiple Clusters en rojo (`unknown`).

`datagrid-ha-hub` usa generador **list** (solo hub). No hace falta GitOpsCluster
si los clusters ya están en Argo (`argocd cluster add`).

### Consola ACM: “placement referenced… is not found” (ACM 2.17.5)

En 2.17.5 el chart de consola hardcodea `DISABLE_EVENTS=true`. Sin el watch de
eventos, el backend no cachea `Placement`/`PlacementDecision` y la topología
marca **Multiple Clusters** en rojo aunque el Placement exista y Argo despliegue
bien. Workaround de lab (pausar el operador MCH para que no revierta el env):

```bash
# 1) Pausar reconciliación MCH (también fijar replicas=0 en el CSV si OLM las restaura)
oc scale deploy/multiclusterhub-operator -n open-cluster-management --replicas=0

# 2) Habilitar watches de la consola
oc set env deploy/console-chart-console-v2 -n open-cluster-management DISABLE_EVENTS=false
oc rollout status deploy/console-chart-console-v2 -n open-cluster-management

# 3) Comprobar: aggregate debe devolver placement + placementDecision
# (hard refresh de la página de la ApplicationSet en la consola ACM)
```

Revertir al terminar el lab: restaurar `DISABLE_EVENTS=true` (o dejar que MCH
recree el Deployment) y `oc scale deploy/multiclusterhub-operator -n
open-cluster-management --replicas=1` (Basic) además de deshacer el patch del
CSV si se aplicó.

```bash
oc apply -f applicationset-instance.yaml
```


Argo CD crea estas Applications (el orden de `sync-wave` en metadata de Application es
**orientativo**: con `syncPolicy.automated` cada Application sincroniza de forma independiente;
las waves dentro de un mismo chart Helm sí ordenan recursos):

| Wave (meta) | Qué | Dónde |
|-------------|-----|-------|
| 1 | `acm-governance` (ManagedClusters, ClusterSet; import = Paso 2d) | hub-c |
| 2 | `site-shared-*`, `datagrid-site-*` | site-a, site-b |
| 3 | `rhbk-site-*` | site-a, site-b |
| 4 | `edge-proxy` (Gateway API HTTPRoute 50/50) | hub-c |
| 5 | `client-app-site-*` | site-a, site-b |

```bash
# Monitorear el despliegue
watch oc -n openshift-gitops get application
```

---

## InstallPlans OLM (Automatic)

Data Grid, RHBK, ACM bootstrap y RHCL usan `installPlanApproval: Automatic`.
OLM aprueba e instala CSVs del canal sin paso manual. Revisar upgrades de canal
en lab/producción si el Operator mueve major/minor.

---

## Health gates antes de probar el edge

```bash
# Operators CSV Succeeded (en cada spoke)
for CTX in site-a-context site-b-context; do
  oc --context=$CTX -n datagrid get csv
  oc --context=$CTX -n keycloak get csv
done

# Workloads
oc --context=site-a-context -n datagrid get infinispan
oc --context=site-a-context -n keycloak get keycloak
oc --context=site-a-context -n keycloak get route keycloak \
  -o jsonpath='{.spec.tls.termination}{"\n"}'   # esperado: passthrough

HUB_SFX=$(oc -n datagrid-ha-system get secret datagrid-ha-config \
  -o jsonpath='{.data.hub-route-suffix}' | base64 -d)

# Via hub edge (usar -L en Keycloak: / → /admin/ en el mismo host)
curl -skL -o /dev/null -w "kc:%{http_code}\n" "https://keycloak.${HUB_SFX}/admin/"
curl -sk "https://datagrid.${HUB_SFX}/rest/v2/cache-managers/default/health/status"
curl -skL -o /dev/null -w "probe-kc:%{http_code}\n" "https://app.${HUB_SFX}/probe/keycloak"
curl -skL -o /dev/null -w "probe-dg:%{http_code}\n" "https://app.${HUB_SFX}/probe/datagrid"
```

### Troubleshooting rápido (503 / landing rojo)

| Síntoma | Acción |
|---------|--------|
| KC Route “pods are down” | Confirmar `passthrough` + Secret `keycloak-tls` |
| Edge DG 503, spoke OK con `curl -sk` | `DestinationRule` debe tener `insecureSkipVerify: true` |
| Browser/landing KC rojo con 503 a `keycloak-admin.*` | `spec.hostname.admin` = mismo URL que `hostname` (hub) |
| InstallPlan Pending | Subscription `Automatic`; o `oc patch installplan … approved:true` |

Más detalle: [07-how-it-works.md](07-how-it-works.md#fallos-típicos-lab).
