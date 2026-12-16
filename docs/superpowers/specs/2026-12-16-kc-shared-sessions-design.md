# Design: Keycloak shared sessions via hub Data Grid + AA/AP docs

**Date:** 2026-12-16  
**Status:** Approved (user) — ready for implementation plan  
**Related:** edge-proxy hub HTTPRoute; `helm/rhbk` per-site; `docs/04-runbook-weights.md`

## Problem

Con active/activo 50/50 en el edge, cada sitio tiene su propio Keycloak + Postgres +
caché embebida (`jdbc-ping`). Un login en site-a no es válido en site-b → re-login
al cambiar de backend. El usuario quiere **sesión compartida** usando **un Data Grid
compartido en el hub**, y documentación clara de **límites activo/activo** y de
**cómo pasar a activo/pasivo por GitOps**.

## Decisions (locked)

| Topic | Choice |
|-------|--------|
| Session store | Data Grid **en hub-c** (Infinispan dedicado a RHBK) |
| App Data Grid | Sigue **por sitio**; no se mezcla con sesiones KC |
| Postgres KC | Sigue **por sitio** (no DB compartida / no Route SQL) |
| Expose hub DG | Route OCP **passthrough** Hot Rod en hub (`kc-cache.<hub-route-suffix>`) |
| Edge `datagrid.<hub>` | Sin cambio: sigue balanceando DG de **app** hacia spokes |
| Activo/pasivo tráfico | Pesos `helm/edge-proxy/values.yaml` (GitOps) |
| Persistencia sesión | Remoto Infinispan (features RHBK abajo); **experimental** en KC/RHBK 26 |

## Goals

- Ambos Keycloak (site-a/b) usan el mismo Infinispan del hub para sesiones/caché vía Hot Rod.
- Documentar límites del activo/activo con este modelo.
- Documentar procedimiento GitOps activo/pasivo (`100/0` / `0/100` / volver a `50/50`).
- No romper el path actual de app Hot Rod local ni el edge HTTP de `app|keycloak|datagrid`.
- **`https://app.<hub>/` protegido con AuthPolicy (Connectivity Link)** + usuario demo para probar login/sesión.
- Documentar **credenciales** Keycloak admin + Data Grid para inspeccionar sesiones.

## Non-goals

- Postgres compartida entre sitios.
- xsite entre Data Grid de app (site-a ↔ site-b).
- VPN / Service Mesh privado (lab OpenTLC usa Route + TLS).
- Sticky session avanzada / RateLimitPolicy (salvo que haga falta para el lab OIDC).
- oauth2-proxy u otro sidecar de auth (reemplazado por AuthPolicy).
- Declarar el path experimental Infinispan remoto como “soportado producción Red Hat” sin matices.

## Support / product caveat (must document)

En Keycloak / RHBK **26**, sesiones en Infinispan **externo** multi-site usan features
`multi-site` + `clusterless` y **deshabilitan** `persistent-user-sessions`. Upstream lo
marca como **experimental** (no producción). El lab lo adopta a sabiendas; la alternativa
soportada “multi-site con sesiones en DB” exigiría Postgres compartida/replicada (fuera
de alcance).

Referencias: [Storing sessions in Keycloak 26](https://www.keycloak.org/2024/12/storing-sessions-in-kc26),
RHBK Server Configuration (`cache-remote-host`, etc.).

## Design

### 1. Hub Data Grid “sessions”

- Nueva Application Argo en hub (p.ej. `datagrid-sessions`) desplegando Infinispan en
  namespace `datagrid-sessions` (reutilizar `helm/datagrid` con `values-hub-sessions.yaml`
  o chart fino).
- Tamaño lab: 1–3 réplicas; caches orientadas a sesiones KC (no las de la app).
- Credenciales Hot Rod propias (Secret); no reutilizar las del DG de app en spokes.
- Route en hub:
  - host: `kc-cache.{{ hub-route-suffix }}`
  - TLS passthrough → Service Infinispan `:11222`
- **No** añadir este host al chart `edge-proxy` components (no es backend spoke).

### 2. RHBK en ambos sitios

Cambios en `helm/rhbk` (ambos `values-site-*`):

- Features: habilitar `multi-site`, `clusterless`; deshabilitar `persistent-user-sessions`
  (hoy el CR habilita `persistent-user-sessions` — hay que invertirlo para este modo).
- Opciones / env equivalentes Operator:
  - `cache-remote-host` = `kc-cache.<hub-route-suffix>` (o IP/FQDN alcanzable)
  - `cache-remote-port` = `11222`
  - username/password del usuario Hot Rod del DG hub
- Quitar dependencia de `cache-stack: jdbc-ping` como único cluster (el remoto reemplaza
  el modelo embebido multi-pod para sesiones en este diseño).
- Hostname público KC sin cambio: `https://keycloak.<hub>` (admin = mismo host).
- Postgres local sin cambio.

Validación lab: login vía hub → matar/forzar weight al otro sitio → misma sesión
sigue válida (cookie/refresh) sin re-login.

### 3. Config Secret / values

Ampliar `datagrid-ha-config` / `devDefaults`:

| Key | Uso |
|-----|-----|
| `kc-cache-host` | FQDN Hot Rod (ej. `kc-cache.apps.…`) opcional si se compone del suffix |
| (password) | En values/Secret de chart, no necesariamente en el Secret de hostnames |

Composición por defecto: `kc-cache.{{ hub-route-suffix }}`.

### 3b. OIDC en `app.<hub>` vía **AuthPolicy** (Connectivity Link)

**Decisión:** la lógica de auth la aplica Kuadrant/Authorino en el **edge del hub**, no
oauth2-proxy ni la app. Patrón alineado al repo
[connectivity-link AuthPolicy + Keycloak](https://github.com/maximilianoPizarro/connectivity-link/blob/main/rhcl-operator/keycloak-authpolicy.yaml).

1. **Realm** (`KeycloakRealmImport`):
   - Usuario lab: `demo` / `LabDemoUser123!`, role `data-reader`
   - Client `client-app` ya existe (standard flow + redirect `https://app.<hub>/*`)
2. **`AuthPolicy`** en ns `edge-proxy`, `targetRef` → `HTTPRoute/client-app`:
   - `rules.authentication` JWT con `issuerUrl: https://keycloak.<hub>/realms/datagrid`
   - Credencial: `Authorization: Bearer` (y/o cookie si el flujo lab lo requiere)
   - `response.unauthenticated`: **302** a endpoint authorize de Keycloak
     (`client_id=client-app`, `redirect_uri=https://app.<hub>/…`, `response_type=code`, `scope=openid`)
   - Spike de implementación: si RHCL 1.5 en este cluster expone **`OIDCPolicy`** (code +
     token + cookie) de forma más limpia para browser, usarlo **como implementación** del
     mismo objetivo; el contrato funcional sigue siendo “proteger `app.<hub>` con IdP Keycloak
     en el Gateway”. Preferencia de producto del usuario: **AuthPolicy**.
3. **Landing**: tras auth, mostrar identidad (headers que inyecte Authorino, p.ej. subject /
   preferred_username) + hint user `demo`. Paths de probe `/probe/*` **excluidos** del auth
   (`when` / paths públicos) para no romper health checks.
4. **Credenciales consolas** (docs lab / runbook, no en HTML público admin):
   - KC admin: Secret `keycloak-initial-admin`
   - DG spoke: `helm/datagrid/values.yaml` (`admin` / `developer`)
   - DG sessions hub: values dedicados
   - Ver sesiones: KC Admin → realm `datagrid` → Sessions; caches en DG hub sessions

### 4. Documentación

#### 4a. `docs/07-how-it-works.md`

- Diagrama: browser → edge → KC spoke; KC → Hot Rod → DG hub; app → DG local.
- Nota experimental RHBK 26.
- SPOF: caída del DG hub ⇒ impacto SSO en ambos sitios.

#### 4b. Activo/activo — límites (nuevo apartado o `docs/08-active-active-passive.md`)

Documentar:

| Tema | Limitación |
|------|------------|
| Sesión SSO | Depende del DG hub (SPOF) |
| Latencia | Cada request KC puede hablar Hot Rod al hub |
| App cache | Sigue sin replicar A↔B (caché miss tras failover de app) |
| Postgres KC | Realm/users por sitio salvo que se importe igual por GitOps; no es HA de DB |
| Experimental | Path Infinispan externo multi-site no es “supported prod” upstream |
| Edge 50/50 | Sin sticky: requests pueden alternar sitios; con sesión remota debería OK |
| Fallo spoke | Weight/health saca el sitio; sesiones en hub DG sobreviven |

#### 4c. Activo/pasivo — GitOps (ampliar `docs/04-runbook-weights.md`)

Procedimiento canónico (ya existe; reforzar):

1. Editar `helm/edge-proxy/values.yaml`:
   ```yaml
   backends:
     siteA: { weight: 100 }  # activo
     siteB: { weight: 0 }    # pasivo (sin tráfico nuevo)
   ```
2. `git commit` + `git push origin main`
3. Sync Application `edge-proxy` (auto o patch operation)
4. Verificar:
   ```bash
   oc -n edge-proxy get httproute keycloak -o jsonpath='{.spec.rules[0].backendRefs}'
   ```
5. Rollback: `50/50` o `0/100` simétrico.

Aclarar: weight `0` **no** borra Keycloak/DG/app del sitio; solo deja de recibir
tráfico por el edge. El DG de sesiones en hub **sigue** activo.

Checklist “modo pasivo site-b” y “volver a activo/activo”.

### 5. Applicationset

- Entrada hub para `datagrid-sessions` (path chart + values hub).
- Sync-wave: después de RHCL/edge basics, **antes** o en paralelo a `rhbk-site-*`
  (RHBK necesita el endpoint alcanzable; orden preferido: DG sessions Ready → sync RHBK).

## Testing (lab)

1. DG hub Ready + Route `kc-cache.<hub>` acepta Hot Rod (TLS).
2. Ambos Keycloak Ready con remote cache configurado.
3. Login en `https://keycloak.<hub>/…` / app OIDC.
4. Forzar `siteB.weight: 0`, sync edge → sesión sigue válida.
5. Restaurar `50/50` → sin re-login forzado (best effort).
6. (Negativo) Apagar DG hub → documentar síntoma (errores KC / pérdida sesión volátil).

## Risks

| Risk | Mitigation |
|------|------------|
| Feature experimental | Documentar; no vender como prod-ready |
| TLS/certs Hot Rod hub↔spoke | Mismo patrón skip-verify / trust que edge lab |
| Operator RHBK no expone todos los flags | Usar `additionalOptions` / unsupported pod env; spike en plan |
| Network OpenTLC bloquea 11222 | Verificar Route passthrough; fallback documentado |
| Confundir `datagrid.<hub>` (app) con `kc-cache.<hub>` | Nombres y docs explícitos |

## Implementation outline (for later plan)

1. Spike: opciones exactas del CR RHBK 26.4 Operator para `cache-remote-*` + features.
2. Chart/values hub DG sessions + ApplicationSet.
3. Cambios `helm/rhbk` + secrets.
4. Docs 07 + 04/08.
5. Lab verify session stickiness across weight drain.
