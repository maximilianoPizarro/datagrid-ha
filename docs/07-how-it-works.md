# Cómo funciona — Data Grid HA (lab)

Guía corta del path real de tráfico y de qué vive en cada cluster.
Complementa el [resumen ejecutivo](00-executive-summary.md) y el [runbook](03-runbook-install.md).

## Vista en una frase

Los clientes hablan siempre a hostnames del **hub** (`app|keycloak|datagrid.<hub-route-suffix>`).
Un Gateway Istio (Connectivity Link) reenvía HTTPS a las Routes de **site-a** y **site-b**
con pesos 50/50. El hub además aloja un Data Grid de **sesiones Keycloak** (`kc-cache.<hub>`)
y puede aplicar **AuthPolicy** sobre `app.<hub>`. Hot Rod de la **app** sigue siendo local al sitio.

## Quién vive dónde

| Cluster | Rol | Workloads relevantes |
|---------|-----|----------------------|
| **hub-c** | ACM, Argo CD, edge, sesiones KC | `edge-proxy` (+ AuthPolicy), shims `*.apps`, `datagrid-sessions` (`kc-cache.<hub>`) |
| **site-a / site-b** | Datos y auth | DG app, Keycloak (Hot Rod → hub sessions), `client-app` landing |

Config compartida de FQDNs: Secret `datagrid-ha-config` en `datagrid-ha-system`
(también `config.devDefaults` en charts porque Argo no hace Helm `lookup`).

## Hostnames públicos (hub)

| Prefijo | Backend spoke | Uso |
|---------|---------------|-----|
| `app.` | Route `app.<site>` → nginx landing / app | UI de lab + probes same-origin |
| `keycloak.` | Route `keycloak.<site>` (passthrough) | OIDC issuer + consola admin |
| `datagrid.` | Route `datagrid.<site>` (passthrough Hot Rod/REST) | REST health / API |

No hay hostname `keycloak-admin.*` en el edge. El CR de Keycloak usa el **mismo**
`hostname` y `admin` (`https://keycloak.<hub>`). Si admin apunta a otro FQDN sin Route,
el navegador sigue el 302 y ve **503**.

## Path de una request (HTTPS)

```mermaid
sequenceDiagram
  participant C as Cliente / browser
  participant OR as OCP Route shim (hub)
  participant GW as Istio Gateway (edge-proxy)
  participant SE as ServiceEntry + DR
  participant SR as OCP Route (spoke)
  participant POD as Keycloak / DG / app

  C->>OR: https://keycloak.HUB/
  OR->>GW: HTTP :80 (edge → Service Gateway)
  Note over GW: HTTPRoute weight 50/50
  GW->>SE: TLS out (SIMPLE, insecureSkipVerify)
  Note over GW,SE: EnvoyFilter auto_host_rewrite<br/>Host/SNI = keycloak.SITE
  SE->>SR: https://keycloak.SITE/
  SR->>POD: passthrough TLS → pod :8443
```

Piezas del chart `helm/edge-proxy`:

1. **Gateway** `datagrid-ha-edge` (`GatewayClass: istio`) — listener HTTP :80 (MVP lab).
2. **HTTPRoute** por componente — `backendRefs` tipo `Hostname` con `weight`.
3. **ServiceEntry** + **DestinationRule** — DNS externo al spoke; TLS `SIMPLE` con
   `insecureSkipVerify: true` (certs self-signed / passthrough de DG y KC).
4. **EnvoyFilter** — `auto_host_rewrite` para que el Host coincida con la Route del spoke.
5. **Route shim** en hub — `app|keycloak|datagrid.<hub>` → Service del Gateway (DNS `*.apps`).

## Keycloak

- Un cluster RHBK **por sitio**, Postgres **por sitio**, realm vía `KeycloakRealmImport`.
- Expose spoke: Route **passthrough** → Service `keycloak-service:https`.
  `reencrypt` sin `destinationCACertificate` contra `keycloak-tls` → 503 del router
  (“pods are down”).
- TLS del pod: Secret `keycloak-tls` (chart: Issuer + Certificate cert-manager self-signed).
- Hostname estricto = URL pública del hub; el edge reescribe Host al FQDN del spoke
  solo para matchear la Route; el issuer OIDC que publican los clients es `keycloak.<hub>`.

## Data Grid

- Infinispan independiente por sitio (`distributed-cache`, `owners=2`), sin xsite.
- Route spoke passthrough al endpoint del cluster (REST + Hot Rod en el mismo expose).
- Health vía hub:
  `https://datagrid.<hub>/rest/v2/cache-managers/default/health/status` → `HEALTHY`.
- La app real usa Hot Rod a `datagrid-cluster.datagrid.svc` **en el mismo sitio**
  (no atraviesa el hub).

## Sesiones Keycloak compartidas (experimental)

- Ambos RHBK usan features `multi-site` + `clusterless`, sin `persistent-user-sessions`.
- Hot Rod a `kc-cache.<hub>` (Route passthrough en hub, **no** el HTTPRoute 50/50 de `datagrid.<hub>`).
- Upstream lo marca experimental — ver [08-active-active-passive.md](08-active-active-passive.md).

## AuthPolicy en `app.<hub>`

`AuthPolicy` (`helm/edge-proxy`) sobre `HTTPRoute/client-app`: JWT del realm `datagrid`;
sin Bearer → 302 al authorize de Keycloak. Paths `/probe/*` y `/healthz` excluidos.

## Landing `client-app`

Con `landing.enabled`, cada sitio sirve HTML estilizado (`datagrid-ha` + nombre del sitio):

- Links a URLs del **hub** (no a hostnames del spoke).
- Probes same-origin `/probe/keycloak` y `/probe/datagrid` (nginx → hub) para evitar CORS.
- Probe KC: `GET /realms/master` (200 JSON). No usar solo `/` en el browser sin cuidado:
  `/` redirige a `/admin/`; si admin era otro host, `fetch` con `redirect: follow` marcaba rojo.
- Probe DG: health REST anterior.

## Failover / pesos

Editar `helm/edge-proxy/values.yaml` → `backends.siteA|siteB.weight` → push → sync
Application `edge-proxy`. Detalle: [04-runbook-weights.md](04-runbook-weights.md).

Weight `0` = ese sitio deja de recibir tráfico nuevo; los CRs/pods siguen vivos.

## Checklist rápido “¿está bien?”

```bash
HUB_SFX=$(oc -n datagrid-ha-system get secret datagrid-ha-config \
  -o jsonpath='{.data.hub-route-suffix}' | base64 -d)

# Landing
curl -sk "https://app.${HUB_SFX}/" | head -c 200

# Keycloak (consola; follow redirects en el mismo host)
curl -skL -o /dev/null -w "%{http_code} %{url_effective}\n" \
  "https://keycloak.${HUB_SFX}/admin/"

# Data Grid
curl -sk "https://datagrid.${HUB_SFX}/rest/v2/cache-managers/default/health/status"

# Probes como el browser (siguen redirects) — desde hub o spoke app
curl -skL -o /dev/null -w "kc:%{http_code} " "https://app.${HUB_SFX}/probe/keycloak"
curl -skL -o /dev/null -w "dg:%{http_code}\n" "https://app.${HUB_SFX}/probe/datagrid"
```

Esperado: landing HTML con `datagrid-ha`, admin Keycloak **200** en `keycloak.<hub>`,
DG `HEALTHY`, probes **200**.

## Fallos típicos (lab)

| Síntoma | Causa habitual | Qué mirar |
|---------|----------------|-----------|
| Hub KC/DG **503**, app OK | Spoke sin Route / pods / TLS | Routes y pods en `keycloak` / `datagrid` |
| KC Route 503 “pods are down” | `reencrypt` sin CA hacia `keycloak-tls` | Route debe ser **passthrough** (chart actual) |
| Edge DG 503, spoke DG OK con `curl -sk` | Istio verifica cert self-signed | `DestinationRule` `insecureSkipVerify: true` |
| Landing KC rojo, `curl` sin `-L` da 302 | Redirect a `keycloak-admin.*` sin edge | `spec.hostname.admin` = mismo host que `hostname` |
| InstallPlan pendiente | Subscription Manual | Charts usan **Automatic**; aprobar una vez si quedó Manual |
| ACM Placement “not found” | Evento ACM / UI | Workaround `DISABLE_EVENTS` en runbook § ACM |
