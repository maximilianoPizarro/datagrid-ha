# Sizing de Nodos — AWS m5a (AMD EPYC)

## Instancias disponibles

| Tipo | vCPU | RAM | Precio on-demand (us-east-1, ref.) |
|------|------|-----|------------------------------------|
| m5a.2xlarge | 8 | 32 GiB | ~$0.344/h |
| m5a.4xlarge | 16 | 64 GiB | ~$0.688/h |
| m5a.8xlarge | 32 | 128 GiB | ~$1.376/h |

> Precios de referencia — verificar en AWS Pricing Calculator antes de pedir.

## Recursos allocatable por OCP 4.22 (aproximado)

OCP reserva recursos del nodo para el sistema operativo y el kubelet.
La fórmula de reserved memory sigue el modelo de Kubernetes:
- 255 MiB para los primeros 1 GiB
- 25 % del 1–4 GiB, 20 % del 4–8 GiB, 10 % del 8–16 GiB,
  6 % del 16–128 GiB, 2 % del resto

| Tipo | vCPU total | RAM total | vCPU allocatable | RAM allocatable |
|------|-----------|-----------|-----------------|-----------------|
| m5a.2xlarge | 8 | 32 GiB | ~7.5 | ~28.5 GiB |
| m5a.4xlarge | 16 | 64 GiB | ~15.5 | ~59.0 GiB |
| m5a.8xlarge | 32 | 128 GiB | ~31.0 | ~119.5 GiB |

---

## Data Grid — tiers de sizing y matching por instancia

**Restricción base:** anti-affinity hard `topologyKey: kubernetes.io/hostname` → 1 pod DG por nodo.
**Mínimo por sitio:** 3 nodos worker (para 3 pods DG).

### Fórmula heap

```
Xmx  ≈  container.memory × 0.60
datos_unicos (GiB) ≈ Xmx_GiB × pods / owners × 0.70
                   = Xmx_GiB × 3 / 2 × 0.70
```

### Tabla de tiers

| Tier | container.memory | Xmx | datos únicos/sitio | max-count sessions (5 KB/e) | Instancia recomendada |
|------|-----------------|-----|---------------------|-----------------------------|-----------------------|
| **XS** (dev/lab) | 1 Gi | 512 m | ~0.5 GiB | 100 000 | m5a.2xlarge |
| **S** | 2 Gi | 1024 m | ~1.1 GiB | 150 000 | m5a.2xlarge |
| **M** ← base | 4 Gi | 2560 m | ~2.6 GiB | 400 000 | m5a.4xlarge |
| **L** | 8 Gi | 5120 m | ~5.3 GiB | 1 000 000 | m5a.8xlarge |

### CPU por tier

| Tier | CPU request | CPU limit | workers/sitio |
|------|-------------|-----------|--------------|
| XS/S | 250m / 1000m | 1000m / 2000m | 3 × m5a.2xlarge |
| M | 1000m | 4000m | 3 × m5a.4xlarge |
| L | 2000m | 8000m | 3 × m5a.8xlarge |

---

## Capacidad del nodo tras alojar el pod de DG

¿Qué queda disponible en cada nodo después de un pod de Data Grid?

### Escenario A — Tier S + m5a.2xlarge (3 workers/sitio)

**Por nodo** (antes de DG): 7.5 vCPU, 28.5 GiB  
**DG pod** (request): 500m CPU, 2 GiB RAM  
**Disponible tras DG**: 7.0 vCPU, 26.5 GiB

**Espacio para workloads adicionales** (distribuidos entre 3 nodos):
| Workload | Pods | CPU req | RAM req | ¿Cabe? |
|---------|------|---------|---------|--------|
| Keycloak (RHBK) | 2 | 2 × 500m | 2 × 1 Gi | ✅ |
| client-app | 2 | 2 × 250m | 2 × 512 Mi | ✅ |
| Monitoring (node-exporter, etc.) | — | ~200m | ~500 Mi | ✅ |
| **Headroom** | | **~19.5 vCPU** | **~22.5 GiB** | ✅ holgado |

> **Recomendación Tier S / m5a.2xlarge:** ✅ Válido para staging/pre-producción.  
> Usa 3 workers por sitio; todos los workloads del sitio comparten los mismos nodos.  
> Coste est. por sitio: 3 × $0.344 × 24 × 30 ≈ **$743/mes**.

---

### Escenario B — Tier M + m5a.4xlarge (3 workers/sitio) ← RECOMENDADO

**Por nodo** (antes de DG): 15.5 vCPU, 59 GiB  
**DG pod** (request): 1000m CPU, 4 GiB RAM  
**Disponible tras DG**: 14.5 vCPU, 55 GiB

| Workload | Pods | CPU req | RAM req | ¿Cabe? |
|---------|------|---------|---------|--------|
| Keycloak (RHBK) | 2 | 2 × 500m | 2 × 1 Gi | ✅ |
| client-app | 2 | 2 × 250m | 2 × 512 Mi | ✅ |
| Monitoring | — | ~200m | ~500 Mi | ✅ |
| **Headroom** | | **~41 vCPU** | **~49 GiB** | ✅✅ holgado |

> **Recomendación Tier M / m5a.4xlarge:** ✅✅ **Opción de producción estándar.**  
> Sobra mucho margen para otras aplicaciones.  
> Coste est. por sitio: 3 × $0.688 × 24 × 30 ≈ **$1 486/mes**.

---

### Escenario C — Tier L + m5a.8xlarge (3 workers/sitio)

**Por nodo** (antes de DG): 31 vCPU, 119.5 GiB  
**DG pod** (request): 2000m CPU, 8 GiB RAM  
**Disponible tras DG**: 29 vCPU, 111.5 GiB

> **Recomendación Tier L / m5a.8xlarge:** Para cargas de caché > 2 M sesiones o  
> necesidad de alojar workloads intensivos adicionales en los mismos nodos.  
> Coste est. por sitio: 3 × $1.376 × 24 × 30 ≈ **$2 972/mes**.

---

## Sizing del hub-c (ACM + Argo CD + edge Routes)

El hub no ejecuta Data Grid ni Keycloak, solo componentes de plataforma.
El edge del hub usa Connectivity Link + OSSM 3 (`helm/rhcl-bootstrap`, `helm/edge-proxy` HTTPRoute); los spokes siguen con OpenShift Router.

| Componente | CPU req | RAM req |
|-----------|---------|---------|
| ACM hub (MultiClusterHub) | ~2000m | ~4 GiB |
| Argo CD (OpenShift GitOps) | ~500m | ~1 GiB |
| IngressController / edge-proxy Routes | incluido en plataforma | — |
| Monitoring, logging, etc. | ~500m | ~1 GiB |
| **Total hub** | **~3000m** | **~6 GiB** |

**Instancias hub-c recomendadas:**

| Configuración | Instancias | Coste est. | Notas |
|--------------|-----------|-----------|-------|
| Mínima (3 workers) | 3 × m5a.xlarge (4/16) | ~$198/mes | No HA por nodo |
| **Recomendada (3 workers)** | **3 × m5a.2xlarge (8/32)** | **~$744/mes** | ✅ HA multi-zona |
| Alta disponibilidad | 3 × m5a.4xlarge (16/64) | ~$1 487/mes | Si hay workloads adicionales en hub |

> OCP requiere mínimo **3 master nodes** (aparte de los workers).  
> Para masters: `m5a.xlarge` o `m5a.2xlarge` × 3 es suficiente.

---

## Resumen de pedido por ambiente

### Lab / Desarrollo

| Cluster | Rol | Masters | Workers | Tipo worker |
|---------|-----|---------|---------|-------------|
| hub-c | Hub ACM/GitOps | 3 × m5a.xlarge | 2 × m5a.2xlarge | — |
| site-a | DG + KC + App | 3 × m5a.xlarge | 3 × m5a.2xlarge | Tier S |
| site-b | DG + KC + App | 3 × m5a.xlarge | 3 × m5a.2xlarge | Tier S |

**Coste total estimado lab**: ~$3 200/mes

---

### Producción Estándar ← RECOMENDADO

| Cluster | Rol | Masters | Workers | Tipo worker |
|---------|-----|---------|---------|-------------|
| hub-c | Hub ACM/GitOps | 3 × m5a.2xlarge | 3 × m5a.2xlarge | — |
| site-a | DG + KC + App | 3 × m5a.2xlarge | 3 × m5a.4xlarge | Tier M |
| site-b | DG + KC + App | 3 × m5a.2xlarge | 3 × m5a.4xlarge | Tier M |

**Coste total estimado producción**: ~$9 500/mes  
**Capacidad DG por sitio**: 2.6 GiB datos únicos, 400 000 sesiones (5 KB/e)

---

### Producción Alta Capacidad

| Cluster | Rol | Masters | Workers | Tipo worker |
|---------|-----|---------|---------|-------------|
| hub-c | Hub ACM/GitOps | 3 × m5a.2xlarge | 3 × m5a.2xlarge | — |
| site-a | DG + KC + App | 3 × m5a.2xlarge | 3 × m5a.8xlarge | Tier L |
| site-b | DG + KC + App | 3 × m5a.2xlarge | 3 × m5a.8xlarge | Tier L |

**Coste total estimado**: ~$17 500/mes  
**Capacidad DG por sitio**: 5.3 GiB datos únicos, 1 000 000 sesiones (5 KB/e)

---

## Sizing por tier (Helm)

Ajustar recursos en `helm/datagrid/values.yaml` (o overrides `values-site-*.yaml`).
Defaults actuales ≈ Tier M.

Ejemplo Tier S:

```yaml
# Tier S (m5a.2xlarge):
apiVersion: infinispan.org/v1
kind: Infinispan
metadata:
  name: datagrid-cluster
  namespace: datagrid
spec:
  container:
    cpu: "2000m"
    memory: "2Gi"
    extraJvmOpts: >-
      -Xms256m -Xmx1024m -XX:+UseG1GC -XX:MaxGCPauseMillis=200
  unsupported:
    podTemplate:
      spec:
        containers:
        - name: infinispan
          resources:
            requests:
              cpu: "500m"
              memory: "2Gi"
            limits:
              cpu: "2000m"
              memory: "2Gi"
```

```yaml
# Tier L (m5a.8xlarge):
apiVersion: infinispan.org/v1
kind: Infinispan
metadata:
  name: datagrid-cluster
  namespace: datagrid
spec:
  container:
    cpu: "8000m"
    memory: "8Gi"
    extraJvmOpts: >-
      -Xms2g -Xmx5120m -XX:+UseG1GC -XX:MaxGCPauseMillis=200
      -XX:G1HeapRegionSize=32m -XX:InitiatingHeapOccupancyPercent=70
  unsupported:
    podTemplate:
      spec:
        containers:
        - name: infinispan
          resources:
            requests:
              cpu: "2000m"
              memory: "8Gi"
            limits:
              cpu: "8000m"
              memory: "8Gi"
```
