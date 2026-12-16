package com.datagridha.clientapp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.quarkus.logging.Log;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.infinispan.client.hotrod.RemoteCache;
import org.infinispan.client.hotrod.RemoteCacheManager;

import java.time.Instant;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

@ApplicationScoped
public class HotRodAppCacheService implements AppCacheService {

    @Inject
    RemoteCacheManager cacheManager;

    @Inject
    ObjectMapper mapper;

    @ConfigProperty(name = "app.cache.sessions")
    String sessionsCache;

    @ConfigProperty(name = "app.cache.oidc-tokens")
    String oidcTokensCache;

    private final AtomicBoolean lastOk = new AtomicBoolean(false);
    private final AtomicReference<String> lastDetail = new AtomicReference<>("not-written");

    @Override
    public void touch(String username, String name, String email, String site) {
        if (username == null || username.isBlank()) {
            return;
        }
        String key = username + ":" + site;
        String now = Instant.now().toString();
        try {
            RemoteCache<String, String> sessions = cacheManager.getCache(sessionsCache);
            RemoteCache<String, String> oidcTokens = cacheManager.getCache(oidcTokensCache);
            ObjectNode sessionVal = mapper.createObjectNode()
                    .put("username", username)
                    .put("site", site)
                    .put("seenAt", now);
            ObjectNode tokenVal = mapper.createObjectNode()
                    .put("name", name == null ? "" : name)
                    .put("email", email == null ? "" : email)
                    .put("site", site)
                    .put("seenAt", now);
            sessions.put(key, mapper.writeValueAsString(sessionVal));
            oidcTokens.put(key, mapper.writeValueAsString(tokenVal));
            lastOk.set(true);
            lastDetail.set("ok:" + key);
        } catch (Exception e) {
            Log.warnf(e, "Hot Rod write failed for key %s", key);
            lastOk.set(false);
            lastDetail.set(e.getClass().getSimpleName() + ": " + e.getMessage());
        }
    }

    @Override
    public boolean lastWriteOk() {
        return lastOk.get();
    }

    @Override
    public String lastDetail() {
        return lastDetail.get();
    }
}
