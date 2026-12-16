# Riesgos, Límites de Soporte y Checklist Día 2

## Edge balancer — estado de soporte

| Componente | Estado de soporte | Notas |
|------------|------------------|-------|
| OpenShift Router (Routes + `alternateBackends`) | ✅ Soportado por Red Hat | Path actual en `helm/edge-proxy` |
| `helm/edge-proxy/extra/` (HAProxy community) | ❌ DEPRECATED — no aplicar | Material de referencia histórico |

> Riesgo residual del edge: **hub-c como SPOF** (ver R-01).  
> Futuro: Envoy Gateway / Connectivity Link (Kuadrant) puede reemplazar las Routes del hub.

---

## Riesgos y mitigaciones

### R-01: Hub-c como SPOF de tráfico (crítico)

**Impacto:** Si hub-c cae, TODO el tráfico de servicio se interrumpe.

**Mitigaciones disponibles:**

| Mitigación | Viabilidad | Recomendación |
|-----------|-----------|---------------|
| Hub OCP con master nodes multi-zona (3 zonas) | ✅ Si la infra lo soporta | **Recomendada** |
| VIP con múltiples nodos (MetalLB L2 con múltiples réplicas) | ✅ MetalLB maneja failover de nodo | Implementar MetalLB en producción |
| Proxy en VMs externas con keepalived | ✅ Sin dependencia de OCP | Solo si hub-c es single-AZ |
| `cluster-backup-operator` para recovery rápido | ✅ Red Hat soportado | Implementar siempre |

**Riesgo residual:** La caída del cluster hub-c interrumpe el tráfico hasta recuperar el cluster.
El tiempo de recovery depende de la infra (5-30 min con backup ETCD).

**Implementar `cluster-backup-operator`:**
```bash
# Instalar en hub-c (vía OLM)
# Schedule de backup cada hora a Object Storage (S3/OBC)
oc apply -f - <<EOF
apiVersion: cluster.open-cluster-management.io/v1beta1
kind: BackupSchedule
metadata:
  name: schedule-acm
  namespace: open-cluster-management-backup
spec:
  veleroSchedule: "0 */1 * * *"
  veleroTtl: 72h
EOF
```

---

### R-02: Canales OLM desconocidos para OCP 4.22

**Impacto:** Los `channel` en Subscriptions pueden no existir en OCP 4.22.

**Acción requerida antes del despliegue:**
```bash
# Ejecutar el Paso 1 del runbook de instalación para verificar canales reales
for op in advanced-cluster-management gitops-operator datagrid rhbk-operator; do
  oc get packagemanifest "$op" -n openshift-marketplace \
    -o jsonpath='{range .status.channels[*]}{.name}{"\n"}{end}'
done
```

Actualizar canales en `helm/datagrid/values.yaml`, `helm/rhbk/values.yaml`,
`helm/acm-bootstrap/values.yaml` y la Subscription de GitOps del runbook.

---

### R-03: Sesiones de Keycloak perdidas al drenar un sitio

**Impacto:** Usuarios autenticados en site-b pierden sesión cuando site-b se drena.

**Mitigación:** Sticky / balance source en la Route de Keycloak del hub
(`haproxy.router.openshift.io/balance` en `helm/edge-proxy`).
Los usuarios siguen afinados a un backend mientras dure la afinidad.

**Al drenar (peso=0):** No llegan nuevas sesiones a site-b, pero las existentes continúan.
Para forzar migración de sesiones: esperar que las sesiones expiren (30 min por default)
o incrementar el peso gradualmente antes de drenar.

---

### R-04: Hot Rod — TLS pass-through y configuración del cliente

**Impacto:** Los clientes Hot Rod deben usar `intelligence=BASIC` para trabajar con el proxy.
Si usan `intelligence=HASH` o `TOPOLOGY_AWARE`, intentan conectar directamente a los pods
(que no son accesibles desde fuera del cluster) → error de conexión.

**Acción:** Configurar el cliente Hot Rod:
```java
ConfigurationBuilder builder = new ConfigurationBuilder();
builder.addServer()
  .host("datagrid.hub-c.example.com")
  .port(30222)  // NodePort de Hot Rod
  .security()
    .ssl().enabled(true)
    .trustStorePath("/path/to/truststore.jks");  // Cert del proxy
builder.clientIntelligence(ClientIntelligence.BASIC);
```

---

### R-05: Pérdida de caché al hacer failover entre sitios

**Impacto:** Al caer site-b y el tráfico migrar a site-a, los clientes experimentan
cache misses completos (el cache de site-a no tiene los datos de site-b).

**Mitigación:** Diseño intencional (datos efímeros; prioridad disponibilidad).
Asegurarse de que la aplicación cliente maneja cache misses gracefully (fallback a fuente de datos).

---

## Hardening

### SCC (Security Context Constraints)

```bash
# Verificar que los pods usan SCC mínima (restricted-v2 en OCP 4.x)
oc-a -n datagrid get pods -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.metadata.annotations.openshift\.io/scc}{"\n"}{end}'
# Esperado: restricted-v2

# Si un pod necesita SCC mayor, revisar el Operator
# El Data Grid Operator y RHBK Operator deben funcionar con restricted-v2 en OCP 4.22
# Edge: OpenShift Router (Ingress Operator) — SCC gestionado por la plataforma
```

### RBAC mínimo

```bash
# Verificar que el SA del Argo CD solo tiene permisos en sus namespaces
oc-h -n openshift-gitops get rolebinding,clusterrolebinding \
  -l app.kubernetes.io/managed-by=openshift-gitops

```

### TLS

- Data Grid: TLS habilitado (`endpointEncryption.type=Service`) ✅
- Keycloak: HTTPS forzado (`httpEnabled: false`) ✅
- Hub Routes: `reencrypt` / `passthrough` según componente en `helm/edge-proxy` ✅
- Spoke Routes Keycloak: `reencrypt` → Service `keycloak-service` ✅

---

## Checklist Día 2

### Operaciones diarias

- [ ] Verificar estado de los ApplicationSets en Argo CD (todos Synced/Healthy)
- [ ] Verificar alertas de Prometheus (DataGridClusterDegraded, DataGridHeapPressure)
- [ ] Verificar que los 3 pods de Data Grid están Running en cada sitio
- [ ] Verificar que los 2 pods de Keycloak están Running en cada sitio
- [ ] Verificar compliance de ACM Policies

```bash
oc-h -n openshift-gitops get application --no-headers | awk '{print $1, $2}'
oc-h -n acm-policies get policy --no-headers
```

### Operaciones semanales

- [ ] Revisar Routes del hub (`oc -n edge-proxy get route`) y eventos del IngressController
- [ ] Verificar métricas de eviction de Data Grid (si tasa es alta → revisar sizing)
- [ ] Verificar backups del hub (cluster-backup-operator)
- [ ] Revisar actualizaciones disponibles en canales OLM

```bash
oc-a -n datagrid get csv  # Verificar si hay CSV más nuevo en el canal
oc-b -n datagrid get csv
```

### Operaciones mensuales

- [ ] Rotación de certificados (si no es automática con cert-manager)
- [ ] Test de failover completo (TC-03 del plan de pruebas)
- [ ] Revisión de weights de tráfico y capacidad por sitio
- [ ] Revisar actualizaciones del Ingress Operator / OpenShift Router (RHCOS/OCP channel)

### Procedimiento de recovery del hub-c

```bash
# Si hub-c es irrecuperable:
# 1. Aprovisionar nuevo cluster OCP 4.22
# 2. Restaurar desde backup (cluster-backup-operator):
oc apply -f - <<EOF
apiVersion: cluster.open-cluster-management.io/v1beta1
kind: Restore
metadata:
  name: restore-acm
  namespace: open-cluster-management-backup
spec:
  veleroManagedClustersBackupName: latest
  veleroCredentialsBackupName: latest
  veleroResourcesBackupName: latest
EOF
# 3. Re-aplicar applicationset-instance.yaml (Argo CD recrea edge-proxy Routes)
# 4. Verificar que site-a y site-b siguen operando (no dependen de hub-c para datos)
```
