# datagrid-ha — Red Hat Data Grid HA · 3-Cluster GitOps

Repositorio GitOps para desplegar Red Hat Data Grid en alta disponibilidad
sobre 3 clusters OpenShift 4.22, gobernado por ACM y Argo CD (OpenShift GitOps).

## Documentación

| # | Documento |
|---|-----------|
| 0 | [Resumen ejecutivo y diagrama](docs/00-executive-summary.md) |
| 1 | [Matriz de decisiones](docs/01-decision-matrix.md) |
| 2 | [Matriz de versiones y compatibilidad](docs/02-version-matrix.md) |
| 3 | [Runbook de instalación](docs/03-runbook-install.md) |
| 4 | [Runbook cambio de pesos](docs/04-runbook-weights.md) |
| 5 | [Plan de pruebas de HA](docs/05-ha-test-plan.md) |
| 6 | [Riesgos, límites de soporte y checklist día 2](docs/06-risks-day2.md) |

## Instalación rápida

```bash
# 1. Editar values (hostnames, passwords)
# 2. Bootstrap ACM + GitOps + registrar clusters (ver docs/03-runbook-install.md)
# 3. Desplegar todo:
oc apply -f applicationset-instance.yaml
```

Patrón: mismo que [maximilianoPizarro/connectivity-link](https://github.com/maximilianoPizarro/connectivity-link)

## Árbol del repositorio

```
datagrid-ha/
├── clusters/hub-c/
│   ├── acm/                       # ManagedCluster, ClusterSet, Placement, Policy
│   └── gitops/                    # GitOpsCluster, ApplicationSets
├── base/
│   ├── datagrid/                  # Infinispan, Cache, PDB, NetworkPolicy, Monitoring
│   └── rhbk/                      # Keycloak, KeycloakRealmImport, PDB, NetworkPolicy
├── overlays/
│   ├── site-a/                    # Kustomize overlay + patches para CLUSTER-A
│   └── site-b/                    # Kustomize overlay + patches para CLUSTER-B
└── helm/
    └── edge-proxy/                # values.yaml para haproxytech/haproxy-ingress
```

## Clusters

| Nombre | Rol | OCP | Notas |
|--------|-----|-----|-------|
| `site-a` | activo (50 % tráfico) | 4.22.x | Data Grid + RHBK |
| `site-b` | activo (50 % tráfico) | 4.22.x | Data Grid + RHBK |
| `hub-c`  | hub ACM + Argo CD + edge proxy | 4.22.x | Sin Data Grid ni RHBK |

## Aviso de soporte

> El componente `haproxytech/haproxy-ingress` (edge balancer) **no está soportado
> por Red Hat**. Es open source (Apache 2.0). Ver [docs/06-risks-day2.md](docs/06-risks-day2.md).
