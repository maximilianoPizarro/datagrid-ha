# Resumen Ejecutivo — Data Grid HA 3-Cluster

## Decisiones clave

| Decisión | Opción elegida | Justificación |
|----------|---------------|---------------|
| Estrategia DG | Clusters independientes por sitio + failover en edge/cliente | Datos efímeros; prioridad disponibilidad; sin xsite / split-brain |
| Cache type | `distributed-cache`, `owners=2` | Escala horizontal; 3 pods → pierde 1 y sigue operativo |
| Edge balancer | Connectivity Link / Istio `HTTPRoute` (hub) + OCP Routes (spokes) | RHCL + OSSM 3; pesos en `helm/edge-proxy/values.yaml` |
| Keycloak | Independiente por sitio + `KeycloakRealmImport` GitOps | Sin DB compartida entre sitios; issuer público = hostname del hub |
| Secretos | Placeholders en Git / bootstrap manual | Sin ESO/Sealed Secrets en esta iteración |
| MetalLB / VIP | Opcional | Path actual: IngressController del hub + shim Routes; VIP es mejora futura |

## Diagrama de arquitectura

```mermaid
flowchart TD
    CLIENT([Clientes\nREST / OIDC / browser])

    subgraph HUB["hub-c — ACM + Argo CD + edge"]
        ACM[ACM Governance]
        ARGOCD[Argo CD]
        SHIM["OCP Route shim\napp\|keycloak\|datagrid.<hub>"]
        GW["Istio Gateway + HTTPRoute\n50/50 → Hostname backends"]
    end

    subgraph SITE_A["site-a"]
        DGA["Data Grid\nInfinispan · 3 pods"]
        KCA["RHBK Keycloak\n2 pods · Postgres local"]
        APP_A["client-app landing"]
        ROUTE_A_DG["Route passthrough\ndatagrid.<site-a>"]
        ROUTE_A_KC["Route passthrough\nkeycloak.<site-a>"]
        ROUTE_A_APP["Route\napp.<site-a>"]
    end

    subgraph SITE_B["site-b"]
        DGB["Data Grid"]
        KCB["RHBK Keycloak"]
        APP_B["client-app landing"]
        ROUTE_B_DG["Route passthrough\ndatagrid.<site-b>"]
        ROUTE_B_KC["Route passthrough\nkeycloak.<site-b>"]
        ROUTE_B_APP["Route\napp.<site-b>"]
    end

    GIT[(Git + ApplicationSet)]

    CLIENT -->|HTTPS *.apps hub| SHIM
    SHIM --> GW
    GW -->|weight 50| ROUTE_A_DG
    GW -->|weight 50| ROUTE_A_KC
    GW -->|weight 50| ROUTE_A_APP
    GW -->|weight 50| ROUTE_B_DG
    GW -->|weight 50| ROUTE_B_KC
    GW -->|weight 50| ROUTE_B_APP
    ROUTE_A_DG --> DGA
    ROUTE_B_DG --> DGB
    ROUTE_A_KC --> KCA
    ROUTE_B_KC --> KCB
    ROUTE_A_APP --> APP_A
    ROUTE_B_APP --> APP_B
    ACM --> SITE_A
    ACM --> SITE_B
    ARGOCD --> SITE_A
    ARGOCD --> SITE_B
    GIT --> ARGOCD
```

## Flujo de tráfico (50/50 y failover)

1. El cliente resuelve un hostname del hub: `app|keycloak|datagrid.<hub-route-suffix>`.
2. La Route shim del hub termina TLS en el Ingress OCP y envía HTTP al Service del Gateway Istio.
3. `HTTPRoute` elige backend site-a / site-b por `weight` (`ServiceEntry` + TLS hacia la Route HTTPS del spoke).
4. `EnvoyFilter` reescribe el `Host` al FQDN del spoke para que el router del sitio matchee la Route.
5. Hot Rod de la aplicación es **DNS local del sitio** (`*.datagrid.svc`); no pasa por el hub.
6. Pesos `0`/`100` = drenaje activo/pasivo sin borrar workloads ([04-runbook-weights.md](04-runbook-weights.md)).

Detalle paso a paso (TLS, probes, fallos típicos): **[07-how-it-works.md](07-how-it-works.md)**.

## Landing de lab + OIDC

`helm/client-app` (modo landing) muestra el sitio y probes a URLs del hub. `app.<hub>` puede
protegerse con **AuthPolicy** (Connectivity Link) frente a Keycloak; usuario lab `demo`.
Sesiones KC compartidas vía Data Grid en hub (`kc-cache.<hub>`) — path experimental; límites y
activo/pasivo GitOps en [08-active-active-passive.md](08-active-active-passive.md).

## Supuestos registrados

- OCP **4.22** en los 3 clusters. Confirmar con `oc version`. Versiones de operadores: [02-version-matrix.md](02-version-matrix.md).
- Nombres lógicos: `site-a`, `site-b`, `hub-c` (ManagedCluster / contexts).
- Route suffixes y Postgres: Secret `datagrid-ha-config` (+ `config.devDefaults` en charts para Argo).
- DB Keycloak: PostgreSQL independiente por sitio (sin réplica inter-sitio).
- Sin xsite entre Data Grid site-a y site-b.
- Entorno sin air-gap; registry.redhat.io accesible.
- Entrypoint GitOps: `applicationset-instance.yaml` ([03-runbook-install.md](03-runbook-install.md)).
