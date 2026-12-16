package com.datagridha.clientapp;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.util.LinkedHashMap;
import java.util.Map;

@Path("/api/config")
public class ConfigResource {

    @ConfigProperty(name = "app.site")
    String site;

    @ConfigProperty(name = "app.hub-suffix")
    String hubSuffix;

    @ConfigProperty(name = "quarkus.infinispan-client.hosts", defaultValue = "datagrid-cluster.datagrid.svc.cluster.local:11222")
    String hotRod;

    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Map<String, String> config() {
        Map<String, String> body = new LinkedHashMap<>();
        body.put("site", site);
        body.put("hubSuffix", hubSuffix);
        body.put("keycloakAdmin", "https://keycloak." + hubSuffix + "/admin/");
        body.put("authRealm", "https://keycloak." + hubSuffix + "/realms/datagrid");
        body.put("datagridHealth", "https://datagrid." + hubSuffix + "/rest/v2/cache-managers/default/health/status");
        body.put("datagridConsole", "https://datagrid." + hubSuffix + "/console/");
        body.put("appUrl", "https://app." + hubSuffix + "/");
        body.put("hotRod", hotRod);
        return body;
    }
}
