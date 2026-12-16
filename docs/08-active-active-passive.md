# Activo/activo, activo/pasivo y credenciales de lab

## Activo/activo (50/50)

Pesos por defecto en `helm/edge-proxy/values.yaml`:

```yaml
backends:
  siteA: { weight: 50 }
  siteB: { weight: 50 }
```

El Gateway del hub reparte `app|keycloak|datagrid.<hub>` hacia las Routes de ambos sitios.

### Límites (importante)

| Tema | Limitación |
|------|------------|
| SSO / sesión KC | DG hub `kc-cache.<hub>` (ns `datagrid-sessions`). **No** uses `datagrid.<hub>` (eso es el DG de la app en los spokes). Consola: `https://kc-cache.<hub>/console/` · user `developer` / password en `helm/datagrid/values-hub-sessions.yaml`. |
| Path remoto ISPN | RHBK 26 `multi-site` + `clusterless` (experimental). Hot Rod por Route `:443` + truststore (`kc-cache-trust`) + `client-intelligence: BASIC`. Caches: `sessions`, `clientSessions`, `authenticationSessions`, `actionTokens`, `work`, … |
| Caché de app | Data Grid por sitio **sin** xsite — failover de app ⇒ cache miss. |
| Postgres KC | Sigue **por sitio** (realm vía GitOps; no HA de DB). |
| Latencia | Cada lookup de sesión puede ir Hot Rod spoke → hub. |
| Auth en `app.<hub>` | `AuthPolicy` valida JWT; flujo browser completo (code→cookie) puede requerir callback adicional / `OIDCPolicy`. |
| Sticky | No hace falta sticky para sesión si el remote cache funciona; sin él, re-login al cambiar de sitio. |

Detalle de arquitectura: [07-how-it-works.md](07-how-it-works.md).

---

## Activo/pasivo por GitOps

**Apagar un sitio** = weight `0` (deja de recibir tráfico nuevo). Los pods/CRs **siguen**; no se borra nada ni se sincronizan PVCs.

### Drenar site-b (100 % site-a)

1. Editar `helm/edge-proxy/values.yaml`:

```yaml
backends:
  siteA:
    weight: 100
  siteB:
    weight: 0
```

2. Commit + push:

```bash
git add helm/edge-proxy/values.yaml
git commit -m "ops: active-passive drain site-b"
git push origin main
```

3. Sync Application `edge-proxy` (si selfHeal no alcanza):

```bash
oc -n openshift-gitops patch application edge-proxy --type merge \
  -p '{"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
```

4. Verificar:

```bash
oc -n edge-proxy get httproute client-app -o jsonpath='{.spec.rules[0].backendRefs}' ; echo
oc -n edge-proxy get httproute keycloak -o jsonpath='{.spec.rules[0].backendRefs}' ; echo
```

### Volver a activo/activo

```yaml
backends:
  siteA: { weight: 50 }
  siteB: { weight: 50 }
```

Mismo commit/push/sync. El DG de sesiones en hub **no** se apaga al cambiar pesos.

Más detalle operativo: [04-runbook-weights.md](04-runbook-weights.md).

---

## Credenciales de lab (inspección)

| Sistema | URL / acceso | Usuario | Password |
|---------|--------------|---------|----------|
| Keycloak Admin | `https://keycloak.<hub>/admin/` | suele ser `temp-admin` | Secret `keycloak-initial-admin` en ns `keycloak` (por sitio) |
| Keycloak demo (OIDC) | realm `datagrid` | `demo` | `LabDemoUser123!` (`helm/rhbk/values.yaml` → `realm.demoUser`) |
| Client OIDC `client-app` | — | (client) | `LabClientAppOidc123!` |
| Data Grid app (spoke / edge `datagrid.<hub>`) | REST / consola | `admin` / `developer` | `LabAdminPass123!` / `LabDevPass123!` — **no** guarda sesiones KC |
| Data Grid sesiones KC (hub) | Consola `https://kc-cache.<hub>/console/` | `developer` | `LabKcCacheDev123!` (`values-hub-sessions.yaml`) · admin: `LabKcCacheAdmin123!` |

Obtener admin KC generado por el Operator:

```bash
oc --context site-a-context -n keycloak get secret keycloak-initial-admin \
  -o jsonpath='user={.data.username}{"\n"}' | cut -d= -f2 | base64 -d; echo
oc --context site-a-context -n keycloak get secret keycloak-initial-admin \
  -o jsonpath='{.data.password}' | base64 -d; echo
```

### Ver sesiones KC en Data Grid

**No** uses `https://datagrid.<hub>/` (DG de la app; `sessions`/`oidc-tokens` vacíos ahí es normal).

1. Abrí `https://kc-cache.<hub>/console/` → **Open the console**.
2. Login: `developer` / `LabKcCacheDev123!`.
3. **Data Container** → caches `sessions`, `clientSessions`, `authenticationSessions`, …

```bash
# tamaños vía REST (mismo host)
curl -sk -u 'developer:LabKcCacheDev123!' \
  "https://kc-cache.${HUB_SFX}/rest/v2/caches/sessions?action=size"
```

También: Keycloak Admin → realm **datagrid** → **Sessions**.

### Smoke OIDC (Bearer)

```bash
HUB_SFX=$(oc -n datagrid-ha-system get secret datagrid-ha-config \
  -o jsonpath='{.data.hub-route-suffix}' | base64 -d)
TOKEN=$(curl -sk -X POST "https://keycloak.${HUB_SFX}/realms/datagrid/protocol/openid-connect/token" \
  -d "client_id=client-app" -d "client_secret=LabClientAppOidc123!" \
  -d "grant_type=password" -d "username=demo" -d "password=LabDemoUser123!" \
  | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')
curl -sk -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $TOKEN" \
  "https://app.${HUB_SFX}/"
```
