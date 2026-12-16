# Resumen Ejecutivo — Data Grid HA 3-Cluster

## Decisiones clave

| Decisión | Opción elegida | Justificación |
|----------|---------------|---------------|
| Estrategia DG | Clusters independientes por sitio + failover en cliente | Datos efímeros; prioridad disponibilidad; elimina complejidad split-brain de xsite |
| Cache type | `distributed-cache`, `owners=2` | Escala horizontalmente; 2 owners balancea disponibilidad vs overhead (3 pods → pierde 1 y sigue operativo) |
| Edge balancer | `haproxytech/haproxy-ingress` (community) | Health checks TCP activos nativos; `mode tcp` para Hot Rod; chart oficial del proyecto; libre de licencia |
| Keycloak | Independiente por sitio + `KeycloakRealmImport` GitOps | Elimina dependencia de DB compartida entre sitios; sticky sessions en proxy gestionan sesiones cross-site |
| Secretos | Bootstrap manual (`oc create secret`) | Decisión del usuario; sin ESO/Sealed Secrets en esta iteración |
| MetalLB | Incluido como referencia; NodePort en simulación | TODO: activar para producción |

## Diagrama de arquitectura

```mermaid
flowchart TD
    CLIENT([Clientes\nHot Rod / REST / OIDC])
    
    subgraph HUB["CLUSTER-C (hub-c) — Hub ACM + Argo CD"]
        ACM[ACM 2.11\nGovernance]
        ARGOCD[Argo CD\nOpenShift GitOps 1.14]
        HAPROXY["HAProxy Ingress Controller\n(community — haproxytech)\nNodePort / VIP MetalLB\npuertos: 443 HTTP · 11222 Hot Rod"]
        MLB[MetalLB Operator\nIPAddressPool / L2Advertisement\n⚠ TODO: activar para producción]
    end

    subgraph SITE_A["CLUSTER-A (site-a) — Activo 50%"]
        DGA["Data Grid 8.5\nInfinispan CR\n3+ pods · distributed-cache · owners=2"]
        KCA["RHBK 24.0\nKeycloak CR\n2+ pods · PDB · anti-affinity"]
        ROUTE_A_DG[Route passthrough\ndatagrid.apps.site-a]
        ROUTE_A_KC[Route reencrypt\nkeycloak.apps.site-a]
    end

    subgraph SITE_B["CLUSTER-B (site-b) — Activo 50%"]
        DGB["Data Grid 8.5\nInfinispan CR\n3+ pods · distributed-cache · owners=2"]
        KCB["RHBK 24.0\nKeycloak CR\n2+ pods · PDB · anti-affinity"]
        ROUTE_B_DG[Route passthrough\ndatagrid.apps.site-b]
        ROUTE_B_KC[Route reencrypt\nkeycloak.apps.site-b]
    end

    GIT[(Git Repo\nKustomize + Helm values)]

    CLIENT -->|11222 Hot Rod TCP\n443 HTTPS| HAPROXY
    HAPROXY -->|50% weight\nhealth check OK| ROUTE_A_DG
    HAPROXY -->|50% weight\nhealth check OK| ROUTE_B_DG
    HAPROXY -->|50% weight\nsticky session| ROUTE_A_KC
    HAPROXY -->|50% weight\nsticky session| ROUTE_B_KC
    ROUTE_A_DG --> DGA
    ROUTE_B_DG --> DGB
    ROUTE_A_KC --> KCA
    ROUTE_B_KC --> KCB
    ACM -->|Policy: instala operadores| SITE_A
    ACM -->|Policy: instala operadores| SITE_B
    ARGOCD -->|ApplicationSet Placement| SITE_A
    ARGOCD -->|ApplicationSet Placement| SITE_B
    GIT --> ARGOCD
    MLB --> HAPROXY
```

## Flujo de tráfico (50/50 y failover)

1. El cliente (Hot Rod o REST) resuelve el hostname del hub (`datagrid.hub-c.example.com`).
2. HAProxy (hub-c) tiene **2 backends** (site-a + site-b) con `weight=50` cada uno.
3. HAProxy realiza **health checks activos** (TCP para Hot Rod, HTTP `/rest/v2/cache-managers/default/health/status` para REST) cada 5 s.
4. Si un backend falla 3 chequeos consecutivos → se saca del pool automáticamente.
5. El tráfico migra al sitio sano en `fall=3` × 5 s = **15 s de detección**.
6. Clientes Hot Rod con `intelligence=BASIC` reconectan al endpoint del proxy sin necesidad de redescubrir miembros del cluster.

## Supuestos registrados

- OCP **4.22** en los 3 clusters. Confirmar con `oc version`. ⚠ Las versiones de operadores compatibles con 4.22 requieren verificación (ver [docs/02-version-matrix.md](02-version-matrix.md)).
- Clusters: nombres `site-a`, `site-b`, `hub-c`. **TODO: reemplazar con nombres reales**.
- Route suffix: `apps.site-a.example.com`, `apps.site-b.example.com`, `apps.hub-c.example.com`. **TODO**.
- VIP MetalLB: `192.168.0.100`. **TODO: reemplazar**.
- DB Keycloak: PostgreSQL independiente por sitio (conexión local dentro del cluster o externo al cluster, sin replicación inter-sitio).
- Sin xsite entre Data Grid site-a y site-b.
- Entorno sin air-gap; registry.redhat.io y quay.io accesibles.
