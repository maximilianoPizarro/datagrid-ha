# Runbook de Instalación — Data Grid HA 3-Cluster (OCP 4.22)

## Prerequisitos

- `oc` CLI autenticado en hub-c con `cluster-admin`
- `helm` v3.x instalado
- `kustomize` v5.x o `oc kustomize` (incluido en `oc`)
- Clusters site-a y site-b accesibles desde hub-c
- Registry `registry.redhat.io` accesible (sin air-gap)
- Repositorio Git disponible (fork y push de este repo)

---

## Paso 1 — Verificar versiones de operadores en OCP 4.22

```bash
# Ejecutar en hub-c
for op in advanced-cluster-management gitops-operator datagrid rhbk-operator metallb-operator; do
  echo "=== $op ==="
  oc get packagemanifest "$op" -n openshift-marketplace \
    -o jsonpath='{range .status.channels[*]}{.name}{"\t"}{.currentCSV}{"\n"}{end}' 2>/dev/null || echo "NOT FOUND"
done
```

Actualizar `base/*/subscription.yaml` y `clusters/hub-c/acm/policies/install-operators.yaml`
con los canales correctos antes de continuar.

---

## Paso 2 — Instalar ACM en hub-c

```bash
# Crear Namespace
oc new-project open-cluster-management

# Instalar el ACM Operator (vía OperatorHub o CLI)
# TODO: reemplazar <canal> con el canal correcto para OCP 4.22
oc apply -f - <<EOF
apiVersion: operators.coreos.com/v1alpha1
kind: Subscription
metadata:
  name: advanced-cluster-management
  namespace: open-cluster-management
spec:
  channel: <canal>  # TODO: ej. release-2.13
  name: advanced-cluster-management
  source: redhat-operators
  sourceNamespace: openshift-marketplace
  installPlanApproval: Automatic
EOF

# Esperar CSV
oc -n open-cluster-management wait \
  csv -l operators.coreos.com/advanced-cluster-management.open-cluster-management \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=10m

# Crear MultiClusterHub
oc apply -f - <<EOF
apiVersion: operator.open-cluster-management.io/v1
kind: MultiClusterHub
metadata:
  name: multiclusterhub
  namespace: open-cluster-management
spec:
  availabilityConfig: High
EOF

# Esperar hub ready (~5 min)
oc -n open-cluster-management wait multiclusterhub/multiclusterhub \
  --for=jsonpath='{.status.phase}'=Running --timeout=15m
```

---

## Paso 3 — Instalar OpenShift GitOps en hub-c

```bash
# TODO: reemplazar <canal> con el canal correcto para OCP 4.22
oc apply -f - <<EOF
apiVersion: operators.coreos.com/v1alpha1
kind: Subscription
metadata:
  name: openshift-gitops-operator
  namespace: openshift-operators
spec:
  channel: <canal>  # TODO: ej. gitops-1.16
  name: openshift-gitops-operator
  source: redhat-operators
  sourceNamespace: openshift-marketplace
  installPlanApproval: Automatic
EOF

oc -n openshift-operators wait csv \
  -l operators.coreos.com/openshift-gitops-operator.openshift-operators \
  --for=jsonpath='{.status.phase}'=Succeeded --timeout=10m
```

---

## Paso 4 — Unir site-a y site-b al hub ACM

En cada cluster spoke (site-a y site-b):

```bash
# En hub-c: obtener el comando de join (ManagedCluster auto-import)
# Opción 1: usar la consola ACM → Clusters → Import cluster
# Opción 2: CLI con klusterlet-addon-config

# En hub-c, después de que el spoke se une:
oc get managedcluster

# Verificar que site-a y site-b aparecen como "Available: True"
oc get managedcluster site-a -o jsonpath='{.status.conditions[?(@.type=="ManagedClusterConditionAvailable")].status}'
# Resultado esperado: True
```

---

## Paso 5 — Aplicar recursos ACM (ManagedClusterSet, Placements, Policies)

```bash
# En hub-c
# Crear el Namespace de policies
oc apply -f clusters/hub-c/acm/policies/namespace.yaml

# Crear ClusterSet y bindings
oc apply -f clusters/hub-c/acm/clusterset.yaml

# Crear Placements
oc apply -f clusters/hub-c/acm/placements.yaml

# Crear ManagedClusters (si no se hizo por la consola ACM)
# NOTA: solo si los clusters aún no fueron importados automáticamente
oc apply -f clusters/hub-c/acm/managed-clusters.yaml

# Crear Policies (instala operadores en site-a y site-b)
oc apply -f clusters/hub-c/acm/policies/

# Verificar compliance de la policy (puede tardar 2-3 min)
oc -n acm-policies get policy install-datagrid-rhbk-operators \
  -o jsonpath='{.status.compliant}'
# Resultado esperado: Compliant
```

---

## Paso 6 — Habilitar ACM-GitOps integration

```bash
# Habilitar el addon GitOps en los clusters managed
for cluster in site-a site-b; do
  oc apply -f - <<EOF
apiVersion: addon.open-cluster-management.io/v1alpha1
kind: ManagedClusterAddOn
metadata:
  name: application-manager
  namespace: $cluster
spec:
  installNamespace: open-cluster-management-agent-addon
EOF
done

# Aplicar GitOpsCluster
oc apply -f clusters/hub-c/gitops/gitopscluster.yaml

# Verificar que Argo CD registró site-a y site-b como clusters
oc -n openshift-gitops get secret -l argocd.argoproj.io/secret-type=cluster
```

---

## Paso 7 — Crear secretos de bootstrap (NO van en Git)

```bash
# En site-a
oc config use-context site-a-context  # TODO: nombre real del context

# Secret de credenciales Data Grid (ver identities.yaml format en docs de DG 8.x)
oc create secret generic datagrid-credentials -n datagrid \
  --from-literal=identities.yaml="credentials:
- username: developer
  password: CHANGE_ME
  roles:
  - data-reader
  - data-writer
- username: admin
  password: CHANGE_ME_ADMIN
  roles:
  - data-admin"

# Secret de DB Keycloak
oc create secret generic keycloak-db-secret -n keycloak \
  --from-literal=username=keycloak \
  --from-literal=password=CHANGE_ME_KC_DB

# En site-b (repetir lo mismo)
oc config use-context site-b-context  # TODO

oc create secret generic datagrid-credentials -n datagrid \
  --from-literal=identities.yaml="credentials:
- username: developer
  password: CHANGE_ME
  roles:
  - data-reader
  - data-writer
- username: admin
  password: CHANGE_ME_ADMIN
  roles:
  - data-admin"

oc create secret generic keycloak-db-secret -n keycloak \
  --from-literal=username=keycloak \
  --from-literal=password=CHANGE_ME_KC_DB

# En hub-c (edge proxy TLS)
oc config use-context hub-c-context  # TODO
oc create secret tls haproxy-tls-secret -n edge-proxy \
  --cert=tls.crt \
  --key=tls.key
# TODO: generar certificado para keycloak.hub-c.example.com y datagrid.hub-c.example.com
```

---

## Paso 8 — Actualizar Git y hacer push del repositorio

```bash
# Reemplazar todos los TODOs en los YAMLs (hostname, cluster names, etc.)
grep -r "TODO" --include="*.yaml" .

# Push al repositorio GitOps
git add .
git commit -m "feat: initial data grid ha 3-cluster architecture"
git push origin main
```

---

## Paso 9 — Crear ApplicationSets en Argo CD

```bash
# En hub-c
oc config use-context hub-c-context

# Verificar que el configmap acm-placement existe (lo crea ACM-GitOps integration)
oc -n openshift-gitops get configmap acm-placement

# Aplicar ApplicationSets
oc apply -f clusters/hub-c/gitops/applicationsets/

# Verificar que Argo CD sincronizó
oc -n openshift-gitops get application
# Esperado: datagrid-site-a, datagrid-site-b, rhbk-site-a, rhbk-site-b, edge-proxy
```

---

## Paso 10 — Verificar despliegue

```bash
# Data Grid en site-a
oc config use-context site-a-context
oc -n datagrid get infinispan datagrid-cluster
oc -n datagrid get pods -l clusterName=datagrid-cluster
# Esperado: 3 pods Running

# Keycloak en site-a
oc -n keycloak get keycloak keycloak
oc -n keycloak get pods -l app=keycloak
# Esperado: 2 pods Running

# Edge proxy en hub-c
oc config use-context hub-c-context
oc -n edge-proxy get pods
oc -n edge-proxy get ingress

# Test de conectividad Hot Rod (desde hub-c o cliente externo)
# TODO: reemplazar <nodeIP> con IP de un nodo de hub-c y <host> con hostname de DG
curl -k https://datagrid.hub-c.example.com/rest/v2/cache-managers/default/health/status

# Test Keycloak (obtener token)
curl -s https://keycloak.hub-c.example.com/realms/datagrid/.well-known/openid-configuration \
  | python3 -m json.tool | grep issuer
```

---

## Qué es 100% automático vs qué requiere acción manual

| Acción | Automático | Manual |
|--------|-----------|--------|
| Instalar operadores en site-a/site-b | ✅ ACM Policy | — |
| Crear namespaces | ✅ ACM Policy + Argo CD | — |
| Desplegar Data Grid | ✅ Argo CD (ApplicationSet) | — |
| Desplegar Keycloak | ✅ Argo CD (ApplicationSet) | — |
| Importar realm Keycloak | ✅ Argo CD (KeycloakRealmImport) | — |
| Desplegar edge proxy | ✅ Argo CD (Application) | — |
| Crear secretos de bootstrap | — | ✅ `oc create secret` |
| Importar clusters a ACM | — | ✅ Consola ACM o `clusteradm` |
| Generar certificados TLS | — | ✅ cert-manager o manual |
| Reemplazar TODOs en YAMLs | — | ✅ Antes del primer push |
| Verificar canales OLM en OCP 4.22 | — | ✅ Paso 1 de este runbook |
