# Resumen Ejecutivo — Data Grid HA 3-Cluster

## Decisiones clave

| Decisión | Opción elegida | Justificación |
|----------|---------------|---------------|
| Estrategia DG | Clusters independientes por sitio + failover en cliente | Datos efímeros; prioridad disponibilidad; elimina complejidad split-brain de xsite |
| Cache type | `distributed-cache`, `owners=2` | Escala horizontalmente; 2 owners balancea disponibilidad vs overhead (3 pods → pierde 1 y sigue operativo) |
| Edge balancer | OpenShift Router (Routes + `alternateBackends`) | Nativo, soportado por Red Hat; pesos en `helm/edge-proxy/values.yaml` |
| Keycloak | Independiente por sitio + `KeycloakRealmImport` GitOps | Elimina dependencia de DB compartida entre sitios; sticky en Route del hub |
| Secretos | Placeholders en Git / bootstrap manual | Sin ESO/Sealed Secrets en esta iteración |
| MetalLB / VIP | Opcional | El path actual usa el IngressController del hub; VIP MetalLB es mejora futura |

## Diagrama de arquitectura

```mermaid
flowchart TD
    CLIENT([Clientes\nREST / OIDC / app])
    
    subgraph HUB["CLUSTER-C (hub-c) — Hub ACM + Argo CD"]
        ACM[ACM 2.15\nGovernance]
        ARGOCD[Argo CD\nOpenShift GitOps]
        ROUTER["OpenShift Router\nRoutes + alternateBackends 50/50\nExternalName → spoke Routes"]
    end

    subgraph SITE_A["CLUSTER-A (site-a) — Activo 50%"]
        DGA["Data Grid 8.6\nInfinispan CR\n3+ pods · distributed-cache · owners=2"]
        KCA["RHBK 26\nKeycloak CR\n2+ pods · PDB · anti-affinity"]
        ROUTE_A_DG[Route\ndatagrid.apps.site-a]
        ROUTE_A_KC[Route reencrypt\nkeycloak.apps.site-a]
    end

    subgraph SITE_B["CLUSTER-B (site-b) — Activo 50%"]
        DGB["Data Grid 8.6\nInfinispan CR\n3+ pods · distributed-cache · owners=2"]
        KCB["RHBK 26\nKeycloak CR\n2+ pods · PDB · anti-affinity"]
        ROUTE_B_DG[Route\ndatagrid.apps.site-b]
        ROUTE_B_KC[Route reencrypt\nkeycloak.apps.site-b]
    end

    GIT[(Git Repo\napplicationset-instance.yaml + Helm)]

    CLIENT -->|443 HTTPS| ROUTER
    ROUTER -->|50% weight| ROUTE_A_DG
    ROUTER -->|50% weight| ROUTE_B_DG
    ROUTER -->|50% weight sticky| ROUTE_A_KC
    ROUTER -->|50% weight sticky| ROUTE_B_KC
    ROUTE_A_DG --> DGA
    ROUTE_B_DG --> DGB
    ROUTE_A_KC --> KCA
    ROUTE_B_KC --> KCB
    ACM -->|ManagedCluster / Placement| SITE_A
    ACM -->|ManagedCluster / Placement| SITE_B
    ARGOCD -->|ApplicationSet list generator| SITE_A
    ARGOCD -->|ApplicationSet list generator| SITE_B
    GIT --> ARGOCD
```

## Flujo de tráfico (50/50 y failover)

1. El cliente resuelve el hostname del hub (`datagrid.hub-c.example.com` / `keycloak.hub-c.example.com`).
2. El OpenShift Router en hub-c balancea con **2 backends** (site-a + site-b) vía `weight` en Route/`alternateBackends`.
3. Los backends son Services ExternalName que apuntan a las Routes de cada spoke.
4. Si un backend no responde, el Router lo saca del pool (health checks del IngressController).
5. Hot Rod de la app cliente es **local al sitio** (Service DNS), no pasa por el hub.

## Supuestos registrados

- OCP **4.22** en los 3 clusters. Confirmar con `oc version`. ⚠ Las versiones de operadores compatibles con 4.22 requieren verificación (ver [docs/02-version-matrix.md](02-version-matrix.md)).
- Clusters: nombres `site-a`, `site-b`, `hub-c`. **TODO: reemplazar con nombres reales**.
- Route suffix: `apps.site-a.example.com`, `apps.site-b.example.com`, `apps.hub-c.example.com`. **TODO**.
- DB Keycloak: PostgreSQL independiente por sitio (sin replicación inter-sitio).
- Sin xsite entre Data Grid site-a y site-b.
- Entorno sin air-gap; registry.redhat.io y quay.io accesibles.
- Entrypoint GitOps: `applicationset-instance.yaml` (ver [docs/03-runbook-install.md](03-runbook-install.md)).
