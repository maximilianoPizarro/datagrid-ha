# Quarkus client-app → spoke Data Grid Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the nginx landing with a Quarkus JVM app that keeps the same lab UX and, after edge OIDC, writes `sessions` / `oidcTokens` into the per-site Data Grid so `datagrid.<hub>` shows entries.

**Architecture:** Edge `OIDCPolicy` + identity headers stay the auth gate. Quarkus trusts `x-auth-*`, serves the landing from `META-INF/resources`, and uses Quarkus Infinispan client (Hot Rod) to the local `datagrid-cluster` Service. Image is built on each spoke via BuildConfig (Docker) from `apps/client-app`, then Deployment switches `landing.enabled: false`.

**Tech Stack:** Quarkus 3 (JVM), Maven, `quarkus-rest`, `quarkus-rest-jackson`, `quarkus-infinispan-client`, OpenShift BuildConfig/ImageStream, Helm `helm/client-app`

## Global Constraints

- No Quarkus OIDC code-flow (edge owns login).
- Hot Rod only to **spoke** DG (`datagrid-cluster.datagrid.svc.cluster.local:11222`), not `kc-cache`.
- Cache names: `sessions` and `oidcTokens` (match live spoke Cache CRs — not hyphenated `oidc-tokens`).
- Keys: `username:site` (e.g. `demo:site-a`).
- Values: JSON metadata only (no raw access tokens).
- JVM only (not native).
- Spec: `docs/superpowers/specs/2026-12-16-quarkus-app-datagrid-design.md`

## File map

| Path | Responsibility |
|------|----------------|
| `apps/client-app/` | Quarkus Maven project + Dockerfile |
| `apps/client-app/src/main/java/com/datagridha/clientapp/` | Identity, Hot Rod writer, REST resources |
| `apps/client-app/src/main/resources/META-INF/resources/` | Landing static UI |
| `helm/client-app/templates/buildconfig.yaml` | BuildConfig + ImageStream (when `build.enabled`) |
| `helm/client-app/values.yaml` | `landing.enabled: false`, image from IS, build + JVM resources |
| `helm/datagrid/templates/caches.yaml` | Per-cache `encoding` from values (spoke ≠ KC protostream) |
| `helm/datagrid/values.yaml` | Spoke cache encoding for app string/JSON |
| `docs/07-how-it-works.md`, `docs/08-active-active-passive.md`, `README.md` | How to verify app DG writes |

---

### Task 1: Spoke Cache encoding + name alignment for Quarkus

**Files:**
- Modify: `helm/datagrid/templates/caches.yaml`
- Modify: `helm/datagrid/values.yaml` (spoke caches)
- Modify: `helm/datagrid/values-hub-sessions.yaml` (keep protostream for KC)
- Modify: `helm/client-app/values.yaml` (`infinispan.caches.oidcTokens: "oidcTokens"`)

**Interfaces:**
- Produces: Cache CR `encoding` from `$cfg.encoding` (default `application/x-protostream` for hub; spoke `application/x-java-object`)
- Produces: client-app config cache name `oidcTokens`

- [ ] **Step 1: Make encoding configurable in Cache template**

In `helm/datagrid/templates/caches.yaml`, replace the hard-coded encoding line with:

```yaml
      <encoding media-type="{{ $cfg.encoding | default "application/x-protostream" }}"/>
```

- [ ] **Step 2: Set spoke encodings + keep hub protostream**

In `helm/datagrid/values.yaml` under each of `caches.sessions` and `caches.oidcTokens` add:

```yaml
    encoding: "application/x-java-object"
```

In `helm/datagrid/values-hub-sessions.yaml`, for every enabled cache add:

```yaml
    encoding: "application/x-protostream"
```

- [ ] **Step 3: Align client-app cache name**

In `helm/client-app/values.yaml`:

```yaml
  caches:
    sessions: "sessions"
    oidcTokens: "oidcTokens"
```

- [ ] **Step 4: Apply spoke Cache CRs live (both sites) and commit**

```bash
export KUBECONFIG=.../datagrid-ha-install.kubeconfig
for site in site-a site-b; do
  ctx=$([ "$site" = site-a ] && echo site-a-context || echo site-b-context)
  helm template dg helm/datagrid -f helm/datagrid/values.yaml -f helm/datagrid/values-${site}.yaml \
    -s templates/caches.yaml | oc --context $ctx apply -f -
done
# Expect cache names sessions + oidcTokens; REST size still works
git add helm/datagrid helm/client-app/values.yaml
git commit -m "fix: encode spoke app caches for Quarkus Hot Rod string values"
```

---

### Task 2: Scaffold Quarkus Maven project

**Files:**
- Create: `apps/client-app/pom.xml`
- Create: `apps/client-app/src/main/resources/application.properties`
- Create: `apps/client-app/src/main/java/com/datagridha/clientapp/ClientAppApplication.java` (optional empty — Quarkus needs none)
- Test: `apps/client-app/src/test/java/com/datagridha/clientapp/HealthResourceTest.java`

**Interfaces:**
- Produces: Maven module group `com.datagridha`, artifact `client-app`, Quarkus 3.15+ or 3.8 LTS matching team preference (use `3.15.1` unless repo already pins another)
- Produces: deps `quarkus-rest`, `quarkus-rest-jackson`, `quarkus-arc`, `quarkus-infinispan-client`, `quarkus-smallrye-health`

- [ ] **Step 1: Write failing health test**

```java
package com.datagridha.clientapp;

import io.quarkus.test.junit.QuarkusTest;
import org.junit.jupiter.api.Test;
import static io.restassured.RestAssured.given;
import static org.hamcrest.CoreMatchers.is;

@QuarkusTest
class HealthResourceTest {
    @Test
    void healthz_ok() {
        given().when().get("/healthz").then().statusCode(200).body(is("ok"));
    }
}
```

Add test deps: `quarkus-junit5`, `rest-assured`.

- [ ] **Step 2: Run test — expect FAIL**

```bash
cd apps/client-app && mvn -q test -Dtest=HealthResourceTest
```

Expected: FAIL (missing resource / project)

- [ ] **Step 3: Minimal `pom.xml` + `HealthResource` + properties**

`HealthResource.java`:

```java
package com.datagridha.clientapp;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;

@Path("/healthz")
public class HealthResource {
    @GET
    @Produces(MediaType.TEXT_PLAIN)
    public String healthz() {
        return "ok";
    }
}
```

`application.properties`:

```properties
quarkus.http.port=8080
quarkus.application.name=client-app
```

- [ ] **Step 4: Run test — expect PASS**

```bash
cd apps/client-app && mvn -q test -Dtest=HealthResourceTest
```

- [ ] **Step 5: Commit**

```bash
git add apps/client-app
git commit -m "feat: scaffold Quarkus client-app with /healthz"
```

---

### Task 3: Identity + Hot Rod session writer (unit/integration style)

**Files:**
- Create: `apps/client-app/src/main/java/com/datagridha/clientapp/IdentityHeaders.java`
- Create: `apps/client-app/src/main/java/com/datagridha/clientapp/AppCacheService.java`
- Create: `apps/client-app/src/main/java/com/datagridha/clientapp/WhoamiResource.java`
- Create: `apps/client-app/src/main/java/com/datagridha/clientapp/SessionTouchFilter.java` (or call from Whoami + Index)
- Create: `apps/client-app/src/test/java/com/datagridha/clientapp/WhoamiResourceTest.java`
- Modify: `application.properties` (infinispan + cache names + site)

**Interfaces:**
- Consumes: headers `x-auth-username`, `x-auth-name`, `x-auth-email`
- Produces: `AppCacheService.touch(Identity id)` → put `sessions` and `oidcTokens`
- Produces: `GET /whoami` → `{"username","name","email"}`
- Config keys: `app.site`, `app.cache.sessions`, `app.cache.oidc-tokens` (value `oidcTokens`)

- [ ] **Step 1: Failing Whoami test**

```java
@QuarkusTest
class WhoamiResourceTest {
    @Test
    void whoami_reads_headers() {
        given()
            .header("x-auth-username", "demo")
            .header("x-auth-name", "Demo User")
            .header("x-auth-email", "demo@example.com")
        .when().get("/whoami")
        .then().statusCode(200)
            .body("username", is("demo"))
            .body("name", is("Demo User"))
            .body("email", is("demo@example.com"));
    }
}
```

- [ ] **Step 2: Run — expect FAIL**

```bash
mvn -q test -Dtest=WhoamiResourceTest
```

- [ ] **Step 3: Implement Identity + Whoami + AppCacheService**

`IdentityHeaders` record + helper from `HttpHeaders`.

`AppCacheService` (inject `@Remote("sessions") RemoteCache<String,String>` and `@Remote("oidcTokens")` — if annotation names must be fixed, use `RemoteCacheManager.getCache(name)` with `@ConfigProperty`).

```java
public void touch(String username, String name, String email, String site) {
    if (username == null || username.isBlank()) return;
    String key = username + ":" + site;
    String now = Instant.now().toString();
    sessions.put(key, "{\"username\":\"" + username + "\",\"site\":\"" + site + "\",\"seenAt\":\"" + now + "\"}");
    oidcTokens.put(key, "{\"name\":\"" + nullToEmpty(name) + "\",\"email\":\"" + nullToEmpty(email)
        + "\",\"site\":\"" + site + "\",\"seenAt\":\"" + now + "\"}");
}
```

Prefer Jackson `ObjectMapper` for JSON (already on classpath via rest-jackson).

On `GET /whoami`, call `touch` when username present.

`application.properties` defaults (overridden by env in K8s):

```properties
app.site=site-a
app.cache.sessions=sessions
app.cache.oidc-tokens=oidcTokens
quarkus.infinispan-client.hosts=datagrid-cluster.datagrid.svc.cluster.local:11222
quarkus.infinispan-client.client-intelligence=TOPOLOGY_AWARE
quarkus.infinispan-client.use-schema-registration=false
```

For `@QuarkusTest`, disable real Hot Rod with `%test` profile:

```properties
%test.quarkus.infinispan-client.devservices.enabled=true
```

Or mock `AppCacheService` with `@InjectMock` in Whoami test so Whoami does not need DG.

- [ ] **Step 4: Run tests — PASS**

```bash
mvn -q test
```

- [ ] **Step 5: Commit**

```bash
git add apps/client-app
git commit -m "feat: whoami + Hot Rod touch for sessions and oidcTokens"
```

---

### Task 4: Landing UI, logout, probes, cache-status

**Files:**
- Create: `apps/client-app/src/main/resources/META-INF/resources/index.html` (port from `helm/client-app/templates/landing-configmap.yaml` index + script; use relative `/whoami`, `/logout`, `/probe/*`)
- Create: `LogoutResource.java`, `ProbeResource.java`, `CacheStatusResource.java`
- Create: `Dockerfile` (multi-stage Maven build → `registry.access.redhat.com/ubi8/openjdk-21-runtime` or Quarkus default JVM image)

**Interfaces:**
- `GET /logout` → `Set-Cookie: jwt=; Domain=app.<hub>; Path=/; Max-Age=0; HttpOnly; SameSite=Lax` + 302 KC end-session (hub URL from config)
- `GET /probe/keycloak`, `GET /probe/datagrid` → outbound HTTPS to hub URLs from config (TLS trust all only if lab requires; prefer JVM trust + public CAs)
- `GET /api/cache-status` → `{ "ok": true/false, "detail": "..." }` after optional touch

Config:

```properties
app.hub-suffix=apps.ocp.kvr5m.sandbox3800.opentlc.com
app.logout-client-id=client-app
```

Build Domain cookie and URLs as `app.${app.hub-suffix}` / `keycloak.${app.hub-suffix}` / `datagrid.${app.hub-suffix}` (same as landing helpers).

- [ ] **Step 1: Port landing HTML into `META-INF/resources/index.html`**

Keep session bar + `loadSession()` fetch `/whoami`. Add small status element calling `/api/cache-status`.

- [ ] **Step 2: Implement Logout + Probe + CacheStatus resources**

Probe: use Java `HttpClient` to hub URLs; return upstream status or 502.

- [ ] **Step 3: Dockerfile**

```dockerfile
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build
COPY pom.xml .
COPY src ./src
RUN mvn -q -DskipTests package

FROM registry.access.redhat.com/ubi9/openjdk-21-runtime:1.21
ENV LANGUAGE='en_US:en'
COPY --from=build --chown=185 /build/target/quarkus-app/lib/ /deployments/lib/
COPY --from=build --chown=185 /build/target/quarkus-app/*.jar /deployments/
COPY --from=build --chown=185 /build/target/quarkus-app/app/ /deployments/app/
COPY --from=build --chown=185 /build/target/quarkus-app/quarkus/ /deployments/quarkus/
EXPOSE 8080
USER 185
ENTRYPOINT ["java","-jar","/deployments/quarkus-run.jar"]
```

Ensure `quarkus.package.jar.type=fast-jar` (default).

- [ ] **Step 4: Local package**

```bash
cd apps/client-app && mvn -q -DskipTests package
```

Expected: `target/quarkus-app/quarkus-run.jar` exists

- [ ] **Step 5: Commit**

```bash
git add apps/client-app
git commit -m "feat: landing, logout, probes, Dockerfile for client-app"
```

---

### Task 5: Helm BuildConfig + switch Deployment to Quarkus

**Files:**
- Create: `helm/client-app/templates/buildconfig.yaml`
- Modify: `helm/client-app/values.yaml`
- Modify: `helm/client-app/values-site-a.yaml` / `values-site-b.yaml` (`app.site` via env)
- Modify: `helm/client-app/templates/deployment.yaml` (env for `APP_SITE`, hub suffix, probes `/q/health/*` or keep `/healthz`)
- Modify: `helm/client-app/templates/configmap.yaml` if needed for hub suffix

**Interfaces:**
- `build.enabled: true`
- `build.git.uri` → repo URL; `build.git.ref: main`; `build.contextDir: apps/client-app`
- Image: `image.repository: image-registry.openshift-image-registry.svc:5000/client-app/client-app` `tag: latest`
- `landing.enabled: false`

- [ ] **Step 1: Add BuildConfig + ImageStream template**

```yaml
{{- if .Values.build.enabled }}
apiVersion: image.openshift.io/v1
kind: ImageStream
metadata:
  name: client-app
  namespace: {{ .Values.namespace }}
---
apiVersion: build.openshift.io/v1
kind: BuildConfig
metadata:
  name: client-app
  namespace: {{ .Values.namespace }}
spec:
  source:
    type: Git
    git:
      uri: {{ .Values.build.git.uri | quote }}
      ref: {{ .Values.build.git.ref | quote }}
    contextDir: {{ .Values.build.contextDir | quote }}
  strategy:
    type: Docker
    dockerStrategy:
      dockerfilePath: Dockerfile
  output:
    to:
      kind: ImageStreamTag
      name: client-app:latest
  triggers:
  - type: ConfigChange
  - type: ImageChange
{{- end }}
```

If the GitHub repo is private, add `source.sourceforge` / `sourceSecret` — use public clone URL if possible: `https://github.com/maximilianoPizarro/datagrid-ha.git`.

- [ ] **Step 2: Flip values for Quarkus**

```yaml
landing:
  enabled: false
build:
  enabled: true
  git:
    uri: "https://github.com/maximilianoPizarro/datagrid-ha.git"
    ref: "main"
  contextDir: "apps/client-app"
image:
  repository: image-registry.openshift-image-registry.svc:5000/client-app/client-app
  tag: "latest"
  pullPolicy: Always
resources:
  requests: { cpu: "100m", memory: "256Mi" }
  limits: { cpu: "1000m", memory: "768Mi" }
probes:
  liveness:  { path: "/healthz", port: 8080, initialDelaySeconds: 30, periodSeconds: 10, failureThreshold: 6 }
  readiness: { path: "/healthz", port: 8080, initialDelaySeconds: 10, periodSeconds: 5, failureThreshold: 6 }
```

Add Deployment env (when not landing):

```yaml
- name: APP_SITE
  value: {{ .Values.config.site | quote }}
- name: APP_HUB_SUFFIX
  value: {{ include "client-app.configValue" (list . "hub-route-suffix") | quote }}
- name: QUARKUS_INFINISPAN_CLIENT_HOSTS
  value: {{ .Values.infinispan.serverList | quote }}
```

Map `APP_SITE` → `app.site` via `quarkus` env rules (`APP_SITE` works with `app.site` if using `quarkus.naming` or set `quarkus.config.locations` — prefer explicit:

```yaml
- name: APP_SITE
  value: ...
```

and in `application.properties`: `app.site=${APP_SITE:site-a}` — Quarkus maps env `APP_SITE` to `app.site` automatically.

- [ ] **Step 3: Ensure DG secret passwords match spoke identities**

Confirm `helm/client-app/templates/secrets.yaml` username `client-app` / `LabClientAppHotRod123!` matches `helm/datagrid/templates/secret.yaml`.

- [ ] **Step 4: Commit Helm changes**

```bash
git add helm/client-app
git commit -m "feat: BuildConfig and Quarkus deployment for client-app"
git push origin main
```

- [ ] **Step 5: Sync / start builds on both spokes**

```bash
# wait Argo or apply helm template
for ctx in site-a-context site-b-context; do
  oc --context $ctx -n client-app start-build client-app --follow
done
oc --context site-a-context -n client-app rollout status deploy/client-app-site-a --timeout=300s
```

Expected: pods Ready; `/healthz` → `ok`

---

### Task 6: Lab verification + docs

**Files:**
- Modify: `docs/07-how-it-works.md` (client-app Quarkus Hot Rod path)
- Modify: `docs/08-active-active-passive.md` (app DG no longer “always empty”)
- Modify: `README.md` smoke bullets
- Modify: `docs/superpowers/specs/2026-12-16-quarkus-app-datagrid-design.md` → Status: Approved / Implemented

- [ ] **Step 1: Browser login**

Open `https://app.apps.ocp.kvr5m.sandbox3800.opentlc.com/` → demo / `LabDemoUser123!` → session bar visible.

- [ ] **Step 2: REST sizes on spoke DG via hub**

```bash
HUB_SFX=apps.ocp.kvr5m.sandbox3800.opentlc.com
# may need a few curls due to 50/50
for i in 1 2 3 4 5; do
  curl -sk -u 'developer:LabDevPass123!' "https://datagrid.${HUB_SFX}/rest/v2/caches/sessions?action=size"; echo
  curl -sk -u 'developer:LabDevPass123!' "https://datagrid.${HUB_SFX}/rest/v2/caches/oidcTokens?action=size"; echo
done
```

Expected: at least one response ≥ 1 for each cache (or verify per-spoke Route if hub LB hits empty site).

- [ ] **Step 3: Update docs + commit**

```bash
git add docs README.md
git commit -m "docs: Quarkus client-app populates spoke Data Grid caches"
git push origin main
```

---

## Spec coverage check

| Spec requirement | Task |
|------------------|------|
| Quarkus replaces nginx UX | 4, 5 |
| Edge OIDC only / x-auth-* | 3 |
| Hot Rod local spoke DG | 3, 5 |
| Write sessions + oidcTokens | 1, 3 |
| BuildConfig ImageStream | 5 |
| JVM | 2, 4 |
| Probes / whoami / logout | 4 |
| Docs + verify datagrid console | 6 |
| Encoding safe for app values | 1 |

## Placeholder scan

None intentional. Open point from spec (Docker vs S2I) resolved: **Docker** in Task 4–5. Cache key `username:site` locked. Probe = Java HttpClient.
