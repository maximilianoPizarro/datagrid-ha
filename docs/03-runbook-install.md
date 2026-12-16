# Runbook de Instalación — Data Grid HA (OCP 4.22)

## Resumen del proceso

```
Paso 1 — Editar values (5 min)
Paso 2 — Bootstrap ACM en hub-c (1 cmd)
Paso 3 — Importar clusters site-a y site-b a ACM
Paso 4 — Bootstrap Argo CD (1 cmd)
Paso 5 — Todo lo demás es automático (Argo CD despliega)
```

---

## Paso 1 — Editar los 4 archivos de configuración

Estos son los ÚNICOS archivos que hay que editar. Todo lo demás se genera desde ellos.

### 1a. `helm/acm-governance/values.yaml`
Reemplazar los nombres reales de los ManagedClusters:
```yaml
clusters:
- name: "nombre-real-cluster-site-a"   # output de: oc get managedcluster
  site: site-a
  trafficWeight: "50"
- name: "nombre-real-cluster-site-b"
  site: site-b
  trafficWeight: "50"
```

### 1b. `helm/datagrid/values-site-a.yaml` y `values-site-b.yaml`
Un valor por archivo:
```yaml
# values-site-a.yaml
expose:
  host: "datagrid.apps.MI-CLUSTER-SITE-A.example.com"
```

### 1c. `helm/rhbk/values.yaml`
Tres valores a editar:
```yaml
hostname:
  proxy: "keycloak.apps.MI-CLUSTER-HUB.example.com"
  admin: "keycloak-admin.apps.MI-CLUSTER-HUB.example.com"
```

### 1d. `helm/rhbk/values-site-a.yaml` y `values-site-b.yaml`
Un valor por archivo:
```yaml
# values-site-a.yaml
db:
  host: "MI-POSTGRES-HOST-SITE-A"
```

### 1e. `helm/edge-proxy/values.yaml`
Hostnames del proxy y backends:
```yaml
proxy:
  keycloak: "keycloak.apps.MI-CLUSTER-HUB.example.com"
  datagridRest: "datagrid.apps.MI-CLUSTER-HUB.example.com"
backends:
  siteA:
    keycloak: "keycloak.apps.MI-CLUSTER-SITE-A.example.com"
    datagridRest: "datagrid.apps.MI-CLUSTER-SITE-A.example.com"
  siteB:
    keycloak: "keycloak.apps.MI-CLUSTER-SITE-B.example.com"
    datagridRest: "datagrid.apps.MI-CLUSTER-SITE-B.example.com"
```

### 1f. Credenciales — reemplazar CHANGE_ME_* en:
- `helm/datagrid/values.yaml` → `credentials.*`
- `helm/rhbk/values.yaml` → `credentials.db.password`, `realm.clients.*.secret`
- `helm/client-app/values.yaml` → secrets de OIDC y DG

Hacer push de los cambios:
```bash
git add helm/
git commit -m "config: set real hostnames and credentials"
git push origin main
```

---

## Paso 2 — Bootstrap ACM en hub-c (una vez)

```bash
# Autenticar en hub-c
oc login https://api.MI-HUB-C.example.com:6443

# Instalar ACM 2.15
helm install acm-bootstrap helm/acm-bootstrap/ \
  --create-namespace -n open-cluster-management

# Aprobar el InstallPlan
sleep 30
PLAN=$(oc -n open-cluster-management get installplan -o name | head -1)
oc -n open-cluster-management patch "$PLAN" \
  --type merge -p '{"spec":{"approved":true}}'

# Esperar ~10-15 min hasta que el hub esté Running
oc -n open-cluster-management wait multiclusterhub/multiclusterhub \
  --for=jsonpath='{.status.phase}'=Running --timeout=20m
```

---

## Paso 3 — Importar site-a y site-b a ACM

Desde la consola ACM (hub-c) → Clusters → Import cluster, o con clusteradm:

```bash
# Generar el comando de join en el hub
clusteradm get token --context hub-c-context

# Ejecutar el token en cada spoke
# (en site-a)
clusteradm join --hub-token <TOKEN> --hub-apiserver <API_HUB> \
  --cluster-name MI-CLUSTER-SITE-A --context site-a-context

# (en site-b)
clusteradm join --hub-token <TOKEN> --hub-apiserver <API_HUB> \
  --cluster-name MI-CLUSTER-SITE-B --context site-b-context

# Aprobar en el hub
clusteradm accept --clusters MI-CLUSTER-SITE-A,MI-CLUSTER-SITE-B \
  --context hub-c-context

# Verificar
oc get managedcluster --context hub-c-context
```

---

## Paso 4 — Aplicar governance y bootstrap Argo CD

```bash
# Governance ACM (ManagedClusters, ClusterSet, Placements, Policies)
helm install acm-governance helm/acm-governance/ \
  --namespace acm-policies --create-namespace

# Instalar OpenShift GitOps si no está instalado
# (verificar canal disponible primero)
oc get packagemanifest gitops-operator -n openshift-marketplace \
  -o jsonpath='{range .status.channels[*]}{.name}{"\n"}{end}'

# Aprobar operadores en site-a y site-b (installPlanApproval: Manual)
for CLUSTER in MI-CLUSTER-SITE-A MI-CLUSTER-SITE-B; do
  oc --context=$CLUSTER-context -n datagrid \
    patch $(oc --context=$CLUSTER-context -n datagrid get installplan -o name | head -1) \
    --type merge -p '{"spec":{"approved":true}}'
  oc --context=$CLUSTER-context -n keycloak \
    patch $(oc --context=$CLUSTER-context -n keycloak get installplan -o name | head -1) \
    --type merge -p '{"spec":{"approved":true}}'
done

# GitOpsCluster + ApplicationSets (Argo CD despliega todo lo demás)
oc apply -f clusters/hub-c/gitops/gitopscluster.yaml
oc apply -f clusters/hub-c/gitops/applicationsets/
```

---

## Paso 5 — Verificar (automático desde aquí)

```bash
# Argo CD despliega en este orden (sync waves):
# wave 2: Data Grid (helm/datagrid)
# wave 3: RHBK (helm/rhbk)
# wave 4: Edge proxy (helm/edge-proxy) → Routes en hub-c
# wave 5: client-app (helm/client-app)

oc -n openshift-gitops get application
# Esperado: datagrid-site-a, datagrid-site-b, rhbk-site-a, rhbk-site-b,
#           edge-proxy, client-app-site-a, client-app-site-b

# Test rápido
curl -sk https://keycloak.apps.MI-CLUSTER-HUB.example.com/health/ready
curl -sk https://datagrid.apps.MI-CLUSTER-HUB.example.com/rest/v2/cache-managers/default/health/status
```

---

## Qué es 100% automático vs manual

| Acción | Modo |
|--------|------|
| Editar 4 archivos values | ✍ Manual (Paso 1) |
| Instalar ACM | ✍ Manual (Paso 2) |
| Importar clusters a ACM | ✍ Manual (Paso 3) |
| Aplicar ApplicationSets | ✍ Manual (Paso 4, una vez) |
| Aprobar InstallPlans OLM | ✍ Manual (Paso 4) |
| Instalar Data Grid + RHBK en site-a y site-b | ✅ Automático (Argo CD) |
| Configurar caches, PDB, NetworkPolicy, Monitoring | ✅ Automático (Argo CD) |
| Desplegar edge proxy con Routes 50/50 | ✅ Automático (Argo CD) |
| Desplegar client-app | ✅ Automático (Argo CD) |
| Importar realm Keycloak | ✅ Automático (Argo CD) |
| Drift detection + self-heal | ✅ Automático (Argo CD selfHeal=true) |
| Cambio de pesos de tráfico | ✍ Editar `helm/edge-proxy/values.yaml` + push |
