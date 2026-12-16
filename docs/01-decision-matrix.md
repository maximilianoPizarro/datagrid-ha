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

| Criterio | HAProxy Ingress (haproxytech) | Envoy Gateway (envoyproxy) | NGINX OSS (ingress-nginx) |
|----------|------------------------------|---------------------------|--------------------------|
| Health checks TCP activos | ✅ Nativos (`option tcp-check`) | ✅ Via xDS | ⚠ Limitados en OSS |
| Health checks HTTP activos | ✅ `option httpchk` | ✅ BackendTLSPolicy | ⚠ Solo passive |
| TCP passthrough (Hot Rod) | ✅ `mode tcp` nativo | ✅ TCPRoute (Gateway API) | ⚠ Via ConfigMap tcp-services |
| Backends externos al cluster | ✅ ExternalName Service | ✅ Backend resource | ✅ ExternalName Service |
| Pesos parametrizables GitOps | ✅ Annotation / ConfigMap | ✅ BackendTrafficPolicy | ⚠ Limitado en OSS |
| Madurez en edge proxying | ✅ Alta (10+ años) | ⚠ Media (2022+) | ✅ Alta |
| Chart oficial del proyecto | ✅ haproxytech/helm-charts | ✅ envoyproxy/gateway-helm | ✅ ingress-nginx/ingress-nginx |
| Licencia | ✅ Apache 2.0 | ✅ Apache 2.0 | ✅ Apache 2.0 |
| Soporte Red Hat | ❌ Community only | ❌ Community only | ❌ Community only |
| **Decisión** | ✅ **ELEGIDA** | — | — |

**Justificación:** health checks TCP/HTTP activos nativos es el criterio más crítico para Hot Rod. HAProxy es la opción más madura y documentada para este patrón de edge proxy con backends externos.

> ⚠ **Límite de soporte:** `haproxytech/haproxy-ingress` no está en el catálogo de Red Hat.
> En incidentes relacionados con este componente, Red Hat derivará al upstream del proyecto.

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

**Justificación:** decisión del usuario; elimina la complejidad de la DB replicada. Las sticky sessions en HAProxy (cookie `SERVERID`) minimizan las re-autenticaciones.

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
