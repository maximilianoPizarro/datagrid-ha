# Matriz de Versiones y Compatibilidad

> Versiones verificadas en docs.redhat.com (diciembre 2026).  
> Verificar siempre contra el [Interoperability Matrix](https://access.redhat.com/articles/4128421).

## Componentes Red Hat (soportados)

| Componente | Versión | Canal OLM | CatalogSource | Fuente |
|------------|---------|-----------|---------------|--------|
| OpenShift Container Platform | **4.22.6** | — | — | [Release notes OCP 4.22](https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/html/release_notes/ocp-4-22-release-notes) |
| ACM (Advanced Cluster Management) | **2.15** | `release-2.15` | `redhat-operators` | [ACM 2.15 Support Matrix](https://access.redhat.com/articles/7133095) |
| OpenShift GitOps (Argo CD) | **TODO** ⚠ | `gitops-X.Y` | `redhat-operators` | `oc get packagemanifest gitops-operator` |
| **Data Grid Operator** | **8.6** | **`8.6.x`** | `redhat-operators` | [DG 8.6 Operator Guide](https://docs.redhat.com/en/documentation/red_hat_data_grid/8.6/html/data_grid_operator_guide/installation) |
| **RHBK Operator (Keycloak)** | **26.6** | **`stable-v26`** | `redhat-operators` | [RHBK 26.6 Operator Guide](https://docs.redhat.com/en/documentation/red_hat_build_of_keycloak/26.6/html-single/operator_guide/index) |
| MetalLB Operator | 4.22.x (ligado a OCP) | `stable` | `redhat-operators` | — |
| cert-manager Operator for RHOCP | TODO ⚠ | `stable-v1` | `redhat-operators` | `oc get packagemanifest openshift-cert-manager-operator` |
| cluster-backup-operator | 4.22.x | `stable` | `redhat-operators` | — |

> ⚠ **OpenShift GitOps**: verificar canal disponible en el cluster real:
> ```bash
> oc get packagemanifest gitops-operator -n openshift-marketplace \
>   -o jsonpath='{range .status.channels[*]}{.name}{"\t"}{.currentCSV}{"\n"}{end}'
> ```

## Componentes community (NO soportados por Red Hat)

| Componente | Chart | Repositorio | Licencia |
|------------|-------|-------------|----------|
| `haproxytech/haproxy-ingress` | haproxy-ingress | https://haproxytech.github.io/helm-charts | Apache 2.0 |
| `quay.io/infinispan/quarkus-quickstart` | — (imagen demo) | https://github.com/infinispan/infinispan-quarkus | Apache 2.0 |

## Notas de upgrade

### Data Grid 8.6 (installPlanApproval: Manual)
```bash
# Aprobar el InstallPlan en cada sitio
for ns in site-a site-b; do
  PLAN=$(oc --context=$ns-context -n datagrid get installplan -o name | head -1)
  oc --context=$ns-context -n datagrid patch "$PLAN" \
    --type merge -p '{"spec":{"approved":true}}'
done
```

### RHBK 26.6 (installPlanApproval: Manual — CRÍTICO)
Aprobar manualmente para evitar upgrade no intencional del pod de Keycloak:
```bash
for ns in site-a site-b; do
  PLAN=$(oc --context=$ns-context -n keycloak get installplan -o name | head -1)
  oc --context=$ns-context -n keycloak patch "$PLAN" \
    --type merge -p '{"spec":{"approved":true}}'
done
```

## Versiones de API (CRDs)

| CRD / Kind | apiVersion | Operador |
|------------|------------|---------|
| `ManagedCluster` | `cluster.open-cluster-management.io/v1` | ACM 2.15 |
| `ManagedClusterSet` | `cluster.open-cluster-management.io/v1beta2` | ACM 2.15 |
| `ManagedClusterSetBinding` | `cluster.open-cluster-management.io/v1beta2` | ACM 2.15 |
| `Placement` | `cluster.open-cluster-management.io/v1beta1` | ACM 2.15 |
| `Policy` | `policy.open-cluster-management.io/v1` | ACM 2.15 |
| `PolicySet` | `policy.open-cluster-management.io/v1beta1` | ACM 2.15 |
| `GitOpsCluster` | `apps.open-cluster-management.io/v1beta1` | ACM 2.15 |
| `ApplicationSet` | `argoproj.io/v1alpha1` | GitOps |
| `Infinispan` | `infinispan.org/v1` | Data Grid 8.6 |
| `Cache` | `infinispan.org/v2alpha1` | Data Grid 8.6 |
| `Keycloak` | `k8s.keycloak.org/v2alpha1` | RHBK 26.6 |
| `KeycloakRealmImport` | `k8s.keycloak.org/v2alpha1` | RHBK 26.6 |
| `IPAddressPool` | `metallb.io/v1beta1` | MetalLB |
| `L2Advertisement` | `metallb.io/v1beta1` | MetalLB |
