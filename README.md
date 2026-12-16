# datagrid-ha — Red Hat Data Grid HA · 3-Cluster GitOps

Repositorio GitOps para desplegar Red Hat Data Grid en alta disponibilidad
sobre 3 clusters OpenShift 4.22, gobernado por ACM y Argo CD (OpenShift GitOps).

![Arquitectura de datagrid-ha: hub-c reparte el tráfico 50/50 entre site-a y site-b](docs/images/architecture-en.png)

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
| 7 | [Cómo funciona (tráfico, edge, probes)](docs/07-how-it-works.md) |
| 8 | [Activo/activo · activo/pasivo GitOps · credenciales](docs/08-active-active-passive.md) |

## Instalación rápida

```bash
# 1. cp config/datagrid-ha-config.yaml → .local.yaml, editar, oc apply en hub + sites
#    + CHANGE_ME passwords en helm/*/values
# 2. Bootstrap RHCL+OSSM3 (edge), ACM + GitOps + registrar Argo/ACM (docs/03)
# 3. Desplegar todo:
oc apply -f applicationset-instance.yaml
```

**Único entrypoint GitOps:** `applicationset-instance.yaml`.  
**Paso 1 hostnames:** Secret `datagrid-ha-config` (Helm `lookup`).  
**Activo/pasivo:** pesos en `helm/edge-proxy/values.yaml`.

Patrón: mismo que [maximilianoPizarro/connectivity-link](https://github.com/maximilianoPizarro/connectivity-link)

## Árbol del repositorio

```
datagrid-ha/
├── applicationset-instance.yaml   # ÚNICO entrypoint GitOps
├── config/                        # Secret de hostnames / sitios / DB hosts
├── helm/
│   ├── acm-bootstrap/
│   ├── rhcl-bootstrap/            # Connectivity Link + OSSM 3 (hub)
│   ├── acm-governance/
│   ├── datagrid/
│   ├── rhbk/
│   ├── edge-proxy/                # Gateway API HTTPRoute → spoke Routes
│   ├── client-app/
│   └── site-shared/               # ConfigMap/PVC idénticos en ambos sitios
└── docs/
```

## Clusters

| Nombre | Rol | OCP | Notas |
|--------|-----|-----|-------|
| `site-a` | activo (50 % tráfico) | 4.22.x | Data Grid + RHBK |
| `site-b` | activo (50 % tráfico) | 4.22.x | Data Grid + RHBK |
| `hub-c`  | hub ACM + Argo CD + edge proxy | 4.22.x | Data Grid `kc-sessions` para sesiones de Keycloak (`remoteCache` apagado por ahora); sin RHBK |

## Edge / soporte

> Hub edge: **Connectivity Link** + OSSM 3 (`HTTPRoute` / `ServiceEntry`).
> Spokes: OpenShift Router. Ver [cómo funciona](docs/07-how-it-works.md) y
> [riesgos día 2](docs/06-risks-day2.md).

Validación rápida del lab: abrir `https://app.<hub-route-suffix>/` (landing con
nombre del sitio) y comprobar dots verdes de Keycloak / Data Grid.
