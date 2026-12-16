# Runbook — Cambio de Pesos de Tráfico (activo / pasivo)

> **Apagar un sitio** = poner su weight en `0` (deja de recibir tráfico).  
> Los workloads y `helm/site-shared` (ConfigMap/PVC) **siguen** en el sitio; no hay borrado ni sync de datos de PVC.

## Pesos actuales: 50/50

Los pesos están en `helm/edge-proxy/values.yaml`:

```yaml
backends:
  siteA:
    weight: 50
  siteB:
    weight: 50
```

El chart renderiza esos valores en `HTTPRoute` (`spec.rules[].backendRefs[].weight`)
hacia las Routes HTTPS de site-a / site-b (Connectivity Link / Istio Gateway).

---

## Procedimiento: 50/50 → 100/0 (drenar site-b, sin downtime)

### Opción A: vía GitOps (recomendada)

1. Editar `helm/edge-proxy/values.yaml`:
   ```yaml
   backends:
     siteA:
       weight: 100
     siteB:
       weight: 0   # 0 = no recibe tráfico nuevo
   ```

2. Commit y push:
   ```bash
   git add helm/edge-proxy/values.yaml
   git commit -m "ops: drain site-b, 100% traffic to site-a"
   git push origin main
   ```

3. Forzar sync en Argo CD (si selfHeal no es inmediato):
   ```bash
   oc -n openshift-gitops patch application edge-proxy \
     --type merge -p '{"operation":{"initiatedBy":{"username":"admin"},"sync":{}}}'
   ```

4. Verificar pesos en las HTTPRoutes del hub:
   ```bash
   oc -n edge-proxy get httproute client-app -o yaml | grep -A30 "backendRefs"
   oc -n edge-proxy get httproute keycloak -o yaml | grep -A30 "backendRefs"
   oc -n edge-proxy get httproute datagrid -o yaml | grep -A30 "backendRefs"
   ```

### Opción B: via ACM label (informativa)

```bash
oc label managedcluster site-b traffic-weight=0 --overwrite
```

> ⚠ Esta label es informativa en la arquitectura actual (el weight real está en
> `helm/edge-proxy/values.yaml`). Ver mejora futura en docs/06-risks-day2.md.

---

## Procedimiento: reintroducir site-b (0 → 50, sin downtime)

1. Editar `helm/edge-proxy/values.yaml`: `backends.siteB.weight: 50`.
2. Commit + push + sync (igual que arriba).
3. Las nuevas conexiones empiezan a ir ~50% a site-b.
4. Las conexiones sticky de Keycloak pueden permanecer en site-a hasta que expire la afinidad.

> Sin downtime: el backend se activa con nuevas sesiones; no hay corte forzado de sesiones existentes.

---

## Verificación de failover (simulación)

```bash
# 1. Simular caída de Data Grid en site-b
oc --context=site-b-context -n datagrid scale statefulset datagrid-cluster --replicas=0

# 2. Esperar detección del Router
sleep 20

# 3. Verificar que el tráfico al proxy del hub sigue OK hacia site-a
for i in $(seq 1 20); do
  curl -sk https://datagrid.hub-c.example.com/rest/v2/cache-managers/default/health/status
done
```

---

## Tiempo de detección y failover

| Evento | Comportamiento |
|--------|----------------|
| Health / upstream down | Envoy deja de usar backends que fallan; DG/KC spoke caídos → 503 en ese weight |
| Cambio de peso GitOps | Efectivo tras sync de la Application `edge-proxy` |
| Reincorporación de sitio | Tras weight > 0 y backend healthy |

> Para detalles de health-check del Router, ver documentación del Ingress Operator de OpenShift.
