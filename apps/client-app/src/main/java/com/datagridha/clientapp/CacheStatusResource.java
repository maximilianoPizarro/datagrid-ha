package com.datagridha.clientapp;

import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;

import java.util.LinkedHashMap;
import java.util.Map;

@Path("/api/cache-status")
public class CacheStatusResource {

    @Inject
    AppCacheService appCache;

    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Map<String, Object> status() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("ok", appCache.lastWriteOk());
        body.put("detail", appCache.lastDetail());
        return body;
    }
}
