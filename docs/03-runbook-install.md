# Runbook de Instalación — Data Grid HA (OCP 4.22)

## Resumen en 3 pasos

```
Paso 1 — Editar values (5 min)        → hostnames, passwords, DB hosts
Paso 2 — Bootstrap (3 cmds)           → ACM + GitOps + registrar clusters
Paso 3 — oc apply -f applicationset-instance.yaml   → Argo CD despliega todo
```

---

## Paso 1 — Editar los values

Reemplazar todos los `REPLACE_ME_*` y `CHANGE_ME_*` en estos archivos:

| Archivo | Qué editar |
|---------|-----------|
| `helm/acm-governance/values.yaml` | Nombres reales de los ManagedClusters |
| `helm/edge-proxy/values.yaml` | Hostnames del proxy y backends (site-a/b) |
| `helm/datagrid/values.yaml` | Passwords de Data Grid |
| `helm/datagrid/values-site-a.yaml` | `expose.host` → Route suffix de site-a (1 línea) |
| `helm/datagrid/values-site-b.yaml` | `expose.host` → Route suffix de site-b (1 línea) |
| `helm/rhbk/values.yaml` | `hostname.proxy`, `hostname.admin`, password DB, secrets OIDC |
| `helm/rhbk/values-site-a.yaml` | `db.host` → host Postgres de site-a (1 línea) |
| `helm/rhbk/values-site-b.yaml` | `db.host` → host Postgres de site-b (1 línea) |
| `helm/client-app/values-site-a.yaml` | `route.host` → hostname app en site-a (1 línea) |
| `helm/client-app/values-site-b.yaml` | `route.host` → hostname app en site-b (1 línea) |
| `applicationset-instance.yaml` | `REPLACE_ME_SITE_A_SERVER` y `REPLACE_ME_SITE_B_SERVER` |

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

### 2a. Instalar ACM en hub-c (una vez)

```bash
oc login https://api.MI-HUB.example.com:6443

helm install acm-bootstrap helm/acm-bootstrap/ \
  --create-namespace -n open-cluster-management

# Aprobar InstallPlan
sleep 30 && PLAN=$(oc -n open-cluster-management get installplan -o name | head -1) \
  && oc -n open-cluster-management patch "$PLAN" --type merge -p '{"spec":{"approved":true}}'

# Esperar ~10-15 min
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

**Opción A — via ACM (recomendado si ACM gestiona los clusters):**
```bash
# Importar clusters a ACM (consola o clusteradm)
clusteradm get token --context hub-c-context

# En cada spoke:
clusteradm join --hub-token <TOKEN> --hub-apiserver <HUB_API> \
  --cluster-name MI-SITE-A --context site-a-context
clusteradm join --hub-token <TOKEN> --hub-apiserver <HUB_API> \
  --cluster-name MI-SITE-B --context site-b-context

# Aprobar en hub
clusteradm accept --clusters MI-SITE-A,MI-SITE-B

# Habilitar integración ACM + Argo CD
oc apply -f clusters/hub-c/gitops/gitopscluster.yaml
```

**Opción B — directo con argocd CLI (más simple para lab):**
```bash
# Login en Argo CD
ARGOCD_URL=$(oc -n openshift-gitops get route openshift-gitops-server -o jsonpath='{.spec.host}')
argocd login $ARGOCD_URL --sso --grpc-web

# Registrar clusters
argocd cluster add site-a-context --name site-a
argocd cluster add site-b-context --name site-b

# Obtener las URLs registradas (para poner en applicationset-instance.yaml)
argocd cluster list
```

Copiar las Server URLs del output y pegarlas en `applicationset-instance.yaml` →
`REPLACE_ME_SITE_A_SERVER` y `REPLACE_ME_SITE_B_SERVER`. Luego hacer push.

---

## Paso 3 — Aplicar el ApplicationSet (1 comando)

```bash
oc apply -f applicationset-instance.yaml
```

Argo CD despliega todo en este orden (sync waves):

| Wave | Qué | Dónde |
|------|-----|-------|
| 1 | `acm-governance` (ManagedClusters, Policies) | hub-c |
| 2 | `datagrid-site-a`, `datagrid-site-b` | site-a, site-b |
| 3 | `rhbk-site-a`, `rhbk-site-b` | site-a, site-b |
| 4 | `edge-proxy` (OCP Routes 50/50) | hub-c |
| 5 | `client-app-site-a`, `client-app-site-b` | site-a, site-b |

```bash
# Monitorear el despliegue
watch oc -n openshift-gitops get application

# Test rápido cuando todo esté Synced/Healthy
curl -sk https://keycloak.MI-HUB.example.com/health/ready
curl -sk https://datagrid.MI-HUB.example.com/rest/v2/cache-managers/default/health/status
```

---

## Aprobar InstallPlans OLM en site-a y site-b

Data Grid y RHBK tienen `installPlanApproval: Manual`. Aprobar después del wave 1:

```bash
for CTX in site-a-context site-b-context; do
  for NS in datagrid keycloak; do
    PLAN=$(oc --context=$CTX -n $NS get installplan -o name 2>/dev/null | head -1)
    [ -n "$PLAN" ] && oc --context=$CTX -n $NS patch "$PLAN" \
      --type merge -p '{"spec":{"approved":true}}'
  done
done
```
