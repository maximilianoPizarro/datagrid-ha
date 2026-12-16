# Matriz de Decisiones

## 1. Estrategia de Data Grid: independiente vs xsite

| Criterio | (A) Clusters independientes + failover cliente | (B) xsite asincrónico A↔B |
|----------|----------------------------------------------|--------------------------|
| Complejidad operativa | ✅ Baja | ❌ Alta (JGroups RELAY2, GossipRouter, exposición inter-cluster) |
| Tolerancia a pérdida de datos | ✅ Aceptable (caché efímero) | ✅ Mínima pérdida asincrónica |
| Split-brain | ✅ No aplica (clusters aislados) | ❌ Requiere `failure-policy=FAIL` o `IGNORE` |
| Failover automático | ✅ Proxy elimina el backend caído | ⚠ Cliente DG gestiona `backup site` |
| Caché miss en failover | ⚠ Sí (clientes van a sitio sano, caché vacío) | ✅ Datos replicados (asincrónico) |
| Tiempo de failover | 15 s (health check × fall) | Inmediato en cliente (si detecta) |
| Soporte Red Hat | ✅ Sí | ✅ Sí (xsite vía Operator) |
| **Decisión** | ✅ **ELEGIDA** | — |

**Justificación:** datos no críticos/efímeros; prioridad disponibilidad; elimina riesgo de split-brain y reducción de complejidad operativa significativa.

---

## 2. Edge balancer: comparación de opciones

| Criterio | OpenShift Router (hub ExternalName) | Connectivity Link (HTTPRoute) | Community HAProxy Ingress |
|----------|-------------------------------------|-------------------------------|---------------------------|
| Health checks | ✅ IngressController | ✅ Envoy / policies | ✅ Nativos |
| Backends externos (spoke Routes) | ❌ ExternalName sin Endpoints → 503 | ✅ ServiceEntry + Hostname `backendRef` | ✅ ExternalName |
| Pesos parametrizables GitOps | ⚠ `alternateBackends` (roto sin Endpoints) | ✅ `HTTPRoute` `backendRefs.weight` | ✅ Annotations |
| Hot Rod vía hub | ⚠ No (app usa Hot Rod local al sitio) | ✅ TCPRoute (futuro) | ✅ `mode tcp` |
| Soporte Red Hat | ✅ Router; patrón hub ExternalName no sirve | ✅ RHCL + OSSM 3 | ❌ Community only |
| **Decisión** | Spokes only (Routes por sitio) | ✅ **ELEGIDA (hub edge)** | Descartada |

**Justificación:** el hub necesita FQDN de otros clusters; RHCL + Istio (`GatewayClass/istio`) con `ServiceEntry`/`DestinationRule`/`HTTPRoute` es el patrón documentado. OpenShift Router sigue exponiendo cada spoke. Pesos en `helm/edge-proxy/values.yaml`. Hot Rod local al sitio.

---

## 3. Keycloak: multi-site vs independiente por sitio

| Criterio | (A) Multi-site (DB compartida / replicada) | (B) Independiente por sitio + GitOps realm sync |
|----------|--------------------------------------------|------------------------------------------------|
| Sesiones cross-site | ✅ Transparente | ⚠ Requiere sticky sessions en proxy |
| Complejidad DB | ❌ Alta (replicación PG entre sitios) | ✅ DB independiente por sitio |
| Consistencia de realm | ✅ Nativa | ✅ GitOps: `KeycloakRealmImport` (idempotente) |
| Failover de usuario | ✅ Transparente | ⚠ Usuario pierde sesión (debe re-login) |
| Soporte Red Hat para multi-site | ✅ Documentado (RHBK 24+) | ✅ Sí |
| Complejidad operativa | ❌ Alta | ✅ Baja |
| **Decisión** | — | ✅ **ELEGIDA** |

**Justificación:** decisión del usuario; elimina la complejidad de la DB replicada.
Issuer y admin públicos usan el hostname del hub (`keycloak.<hub>`); el edge
balancea 50/50 hacia Routes passthrough de cada sitio. Cambiar de backend puede
implicar re-login (sesiones no compartidas entre sitios).

---

## 4. Cache type: distributed vs replicated

| Criterio | distributed-cache (owners=2) | replicated-cache |
|----------|------------------------------|-----------------|
| Overhead de memoria | ✅ 2 × tamaño del dato | ❌ N pods × tamaño del dato |
| Tolerancia a fallos | ✅ Pierde 1 pod de 3 → OK | ✅ Pierde N-1 pods → OK |
| Escalabilidad | ✅ Escala horizontal | ❌ Escala vertical |
| Latencia de lectura | ✅ Baja (1 hop si acierta owner) | ✅ Muy baja (local) |
| **Decisión** | ✅ **ELEGIDA** | — |

---

## 5. Secretos: manual bootstrap vs ESO/Sealed Secrets

| Criterio | Manual bootstrap | ESO + Vault | Sealed Secrets |
|----------|-----------------|-------------|----------------|
| Complejidad | ✅ Mínima | ❌ Alta | ⚠ Media |
| Rotación de secretos | ⚠ Manual | ✅ Automática | ⚠ Re-seal |
| GitOps compliant | ⚠ Secretos fuera de Git | ✅ Referencias en Git | ✅ Encrypted en Git |
| **Decisión** | ✅ **ELEGIDA** (usuario) | — | — |

> ⚠ Con bootstrap manual, los secretos NO están en Git. Documentar el procedimiento de
> re-creación en caso de desastre (ver runbook de instalación).
