# Plan de Pruebas de Alta Disponibilidad

## Prerequisitos para los tests

```bash
# Alias útiles
alias oc-a='oc --context=site-a-context'    # TODO: ajustar context names
alias oc-b='oc --context=site-b-context'
alias oc-h='oc --context=hub-c-context'

# Función de test continuo (corre en background)
function traffic_test() {
  while true; do
    CODE=$(curl -sk -o /dev/null -w "%{http_code}" \
      https://datagrid.hub-c.example.com/rest/v2/cache-managers/default/health/status)
    echo "$(date +%T) HTTP $CODE"
    sleep 1
  done
}
```

---

## TC-01: Caída de un pod de Data Grid

**Objetivo:** confirmar que con owners=2 y 3 réplicas, perder 1 pod no pierde datos.

```bash
# 1. Identificar un pod
oc-a -n datagrid get pods -l clusterName=datagrid-cluster

# 2. Lanzar tráfico continuo
traffic_test &

# 3. Eliminar un pod
oc-a -n datagrid delete pod datagrid-cluster-0

# 4. Verificar: sin errores en traffic_test, pod se recrea automáticamente
oc-a -n datagrid get pods -w

# 5. Verificar estado del cluster DG
oc-a -n datagrid get infinispan datagrid-cluster -o jsonpath='{.status.conditions}'
```

**Criterio de éxito:** 0 errores HTTP durante la eliminación del pod; pod se recrea en < 60 s.

---

## TC-02: Caída de un nodo (node drain)

```bash
# 1. Identificar el nodo donde corre un pod de DG
NODE=$(oc-a -n datagrid get pods -l clusterName=datagrid-cluster \
  -o jsonpath='{.items[0].spec.nodeName}')

# 2. Drenar el nodo
oc-a adm drain $NODE --ignore-daemonsets --delete-emptydir-data --timeout=120s

# 3. Verificar que PDB evita bajar a < 2 réplicas
oc-a -n datagrid get pdb datagrid-pdb

# 4. Uncordon
oc-a adm uncordon $NODE
```

**Criterio de éxito:** PDB respetado; cluster DG opera con 2 pods durante el drain.

---

## TC-03: Caída completa de site-b (simulación)

```bash
# 1. Escalar Data Grid y Keycloak a 0 en site-b
oc-b -n datagrid scale statefulset datagrid-cluster --replicas=0
oc-b -n keycloak scale deployment keycloak --replicas=0

# 2. Lanzar tráfico continuo (ya corriendo)
# traffic_test debería mostrar ~15 s de errores y luego recuperación

# 3. Medir tiempo hasta que HAProxy saca site-b del pool
START=$(date +%s)
while curl -sk https://datagrid.hub-c.example.com/rest/v2/cache-managers/default/health/status | \
  grep -q HEALTHY; do sleep 1; done
# (cuando ya no hay errores y solo site-a responde)
END=$(date +%s)
echo "Failover time: $((END - START)) s"

# 4. Verificar que 100% del tráfico va a site-a
# (checar métricas HAProxy o logs)

# 5. Restaurar site-b
oc-b -n datagrid scale statefulset datagrid-cluster --replicas=3
oc-b -n keycloak scale deployment keycloak --replicas=2
# HAProxy reintroduce site-b en ~10-15 s (rise=2 × 5s)
```

**Criterio de éxito:** failover en < 20 s; reincorporación en < 15 s; 0 errores durante operación normal post-failover.

---

## TC-04: Caída de una réplica del proxy (HAProxy)

```bash
# 1. Verificar 2 réplicas
oc-h -n edge-proxy get pods -l app.kubernetes.io/name=haproxy-ingress

# 2. Eliminar una réplica
oc-h -n edge-proxy delete pod $(oc-h -n edge-proxy get pods \
  -l app.kubernetes.io/name=haproxy-ingress -o name | head -1)

# 3. Verificar sin interrupción del tráfico
# (el Service NodePort redirige al pod restante)

# 4. Pod se recrea automáticamente
oc-h -n edge-proxy get pods -w
```

**Criterio de éxito:** 0 errores durante eliminación del pod; pod recrea en < 60 s.

---

## TC-05: Caída del cluster hub-c (efecto sobre tráfico y gestión)

**⚠ Escenario más crítico — RIESGO RESIDUAL:**

```bash
# Efecto: TODO el tráfico de servicio se interrumpe (el NodePort/VIP es en hub-c).
# Gestión ACM: los clusters continúan operando pero no se aplican cambios GitOps.

# Verificar que site-a y site-b siguen operando internamente:
oc-a -n datagrid get pods
oc-b -n datagrid get pods

# Restauración del hub (ver docs/06-risks-day2.md para cluster-backup-operator):
# 1. Restaurar hub-c (backup ETCD o cluster-backup-operator)
# 2. Verificar ACM recovery:
oc-h -n open-cluster-management get pods
# 3. Verificar Argo CD recovery:
oc-h -n openshift-gitops get pods
# 4. Verificar que HAProxy vuelve a servir tráfico
```

**Criterio de éxito:** tráfico se restaura en < 30 min post-recovery del hub.

---

## TC-06: Split de conectividad entre hub-c y site-b

```bash
# Simular pérdida de conectividad de red entre hub-c y site-b
# (en un entorno real: firewall rule; en simulación: política de red)

# 1. Aplicar NetworkPolicy en hub-c que bloquee egreso a site-b
# (solo en simulación — no hay una forma simple de cortar conectividad entre clusters)

# 2. Observar que HAProxy marca los backends de site-b como DOWN
# (los health checks fallan en ~15 s)

# 3. Verificar que site-a sigue sirviendo 100% del tráfico

# 4. Restaurar conectividad → HAProxy reintroduce site-b en ~10 s
```

---

## TC-07: Cambio de pesos 50/50 → 100/0 sin downtime

```bash
# 1. Lanzar tráfico continuo
traffic_test &

# 2. Seguir el procedimiento de docs/04-runbook-weights.md (Opción A)

# 3. Verificar que durante el cambio no hay errores en traffic_test

# 4. Verificar que después del cambio 100% va a site-a:
# Logs de HAProxy o métricas de requests por backend
```

**Criterio de éxito:** 0 errores durante el cambio; tráfico a site-b = 0 en < 30 s post-sync.

---

## TC-08: Validación de health check (router vivo, servicio caído)

```bash
# Escenario: el pod de HAProxy está vivo pero Data Grid en site-b está caído.
# El health check debe detectar el fallo y sacar site-b del pool.

# 1. Escalar DG a 0 en site-b SIN escalar HAProxy
oc-b -n datagrid scale statefulset datagrid-cluster --replicas=0

# 2. Esperar 15 s (3 chequeos fallidos × 5 s)
sleep 20

# 3. Verificar en métricas HAProxy que site-b está DOWN
curl -s http://<haproxy-pod-ip>:9101/metrics | grep haproxy_server_status

# 4. Verificar que el tráfico REST de Data Grid 100% a site-a
# 5. Restaurar
oc-b -n datagrid scale statefulset datagrid-cluster --replicas=3
```

---

## TC-09: Rotación de certificados TLS

```bash
# 1. Generar nuevo certificado
openssl req -new -x509 -days 365 -nodes \
  -out tls.crt -keyout tls.key \
  -subj "/CN=*.hub-c.example.com"

# 2. Actualizar el Secret (en hub-c)
oc-h -n edge-proxy create secret tls haproxy-tls-secret \
  --cert=tls.crt --key=tls.key \
  --dry-run=client -o yaml | oc-h apply -f -

# 3. HAProxy recarga la configuración automáticamente (sin reinicio).
# El controller de haproxytech hace hot-reload de HAProxy.

# 4. Verificar con curl que el nuevo cert está activo:
curl -sk https://datagrid.hub-c.example.com -v 2>&1 | grep "subject:"

# 5. Verificar 0 errores en tráfico durante la rotación
```

---

## TC-10: Upgrade rolling de Data Grid

```bash
# El Operator gestiona el upgrade rolling vía upgradeType: HotRodRolling
# 1. Cambiar el canal OLM o aprobar el InstallPlan
oc-a -n datagrid get installplan

# 2. Aprobar el plan (si es Manual):
PLAN=$(oc-a -n datagrid get installplan -o name | head -1)
oc-a -n datagrid patch "$PLAN" \
  --type merge -p '{"spec":{"approved":true}}'

# 3. Verificar upgrade rolling (un pod a la vez)
oc-a -n datagrid get pods -w

# 4. Verificar con traffic_test que no hay errores
# El PDB garantiza minAvailable=2 durante el upgrade
```

---

## Resumen de criterios de éxito

| TC | Tiempo máximo de impacto |
|----|-------------------------|
| TC-01 Pod caído | 0 errores |
| TC-02 Node drain | 0 errores (PDB respetado) |
| TC-03 Site caído | < 20 s de failover |
| TC-04 Proxy réplica caída | 0 errores |
| TC-05 Hub caído | Tráfico cortado hasta recuperar hub |
| TC-06 Conectividad cortada | < 20 s de failover |
| TC-07 Cambio pesos | 0 errores |
| TC-08 Servicio caído, router vivo | < 20 s detección |
| TC-09 Rotación certs | 0 errores (hot-reload) |
| TC-10 Upgrade rolling | 0 errores (PDB activo) |
