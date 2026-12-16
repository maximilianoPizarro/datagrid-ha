# Runbook — Cambio de Pesos de Tráfico

## Pesos actuales: 50/50

Los pesos están definidos en las anotaciones de los Services ExternalName en
`helm/edge-proxy/extra/services.yaml` (`haproxy.org/server-weight`).

---

## Procedimiento: 50/50 → 100/0 (drenar site-b, sin downtime)

### Opción A: vía GitOps (recomendada)

1. Editar `helm/edge-proxy/extra/services.yaml`:
   ```yaml
   # datagrid-hotrod-site-a
   haproxy.org/server-weight: "100"
   # datagrid-hotrod-site-b
   haproxy.org/server-weight: "0"   # 0 = no recibe tráfico nuevo
   ```
   Repetir para `keycloak-site-a/b` y `datagrid-rest-site-a/b`.

2. Commit y push:
   ```bash
   git add helm/edge-proxy/extra/services.yaml
   git commit -m "ops: drain site-b, 100% traffic to site-a"
   git push origin main
   ```

3. Forzar sync en Argo CD (si selfHeal no es inmediato):
   ```bash
   oc -n openshift-gitops patch application edge-proxy \
     --type merge -p '{"operation":{"sync":{"syncStrategy":{"hook":{}}}}}'
   ```

4. Verificar que HAProxy actualizó los backends:
   ```bash
   # El endpoint stats de HAProxy (si está expuesto) muestra el estado de cada servidor
   curl -s http://<node-ip>:31024/stats | grep -E "(site-a|site-b).*wght"
   ```

5. Verificar métricas (tráfico 0 a site-b):
   ```bash
   # Si HAProxy expone métricas Prometheus (puerto 9101)
   curl -s http://<haproxy-pod-ip>:9101/metrics | grep haproxy_server_weight
   ```

### Opción B: via ACM label (para failover de emergencia)

Cambiar el label `traffic-weight` del ManagedCluster site-b:

```bash
oc label managedcluster site-b traffic-weight=0 --overwrite
```

> ⚠ Esta label es informativa en la arquitectura actual (el weight real está en el
> values.yaml). Para que sea funcional, se requiere un webhook o controller adicional
> que sincronice el label con los values de HAProxy. Ver mejora futura en
> docs/06-risks-day2.md.

---

## Procedimiento: reintroducir site-b (0 → 50, sin downtime)

HAProxy maneja la reintroducción suavemente porque ya tiene el servidor configurado
(weight=0, no eliminado). Al cambiar el peso:

1. Editar `services.yaml`: `haproxy.org/server-weight: "50"` en site-b.
2. Commit + push + sync (igual que arriba).
3. Las nuevas conexiones empiezan a ir al 50% a site-b.
4. Las conexiones existentes (incluidas las sticky de Keycloak) permanecen en site-a
   hasta que el usuario cierre sesión o la cookie expire.

> Sin downtime: el backend se activa gradualmente con nuevas sesiones, no hay
> corte de sesiones existentes.

---

## Verificación de failover (simulación)

```bash
# Verificar que HAProxy saca un backend caído del pool
# 1. Escalar Data Grid a 0 en site-b (simula caída del sitio)
oc -n datagrid scale statefulset datagrid-cluster --replicas=0  # (en contexto site-b)

# 2. Esperar detección (fall=3, interval=5s → ~15s)
sleep 20

# 3. Verificar que HAProxy marcó el backend como DOWN
curl -s http://<node-ip>:31024/stats | grep site-b

# 4. Verificar que el tráfico fluye 100% a site-a
# (no debe haber errores en las peticiones al proxy)
for i in $(seq 1 20); do
  curl -sk https://datagrid.hub-c.example.com/rest/v2/cache-managers/default/health/status
done
```

---

## Tiempo de detección y failover

| Evento | Parámetro | Tiempo |
|--------|-----------|--------|
| Health check intervalo | `check-interval: 5s` | — |
| Chequeos antes de DOWN | `fall=3` (default HAProxy) | 3 × 5 s = **15 s** |
| Chequeos antes de UP | `rise=2` (default HAProxy) | 2 × 5 s = **10 s** |
| Tiempo total failover | Detección + routing | **~15-20 s** |
| Reincorporación de sitio | Detección + routing | **~10-15 s** |

> Para reducir el tiempo de detección, disminuir `check-interval` a `2s` y `fall=2`.
> Costo: más tráfico de health checks y mayor sensibilidad a faults transitorios.
