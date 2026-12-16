package com.datagridha.clientapp;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

@Path("/probe")
public class ProbeResource {

    @ConfigProperty(name = "app.hub-suffix")
    String hubSuffix;

    private final HttpClient client = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    @GET
    @Path("/keycloak")
    public Response keycloak() {
        return probe("https://keycloak." + hubSuffix + "/realms/master");
    }

    @GET
    @Path("/datagrid")
    public Response datagrid() {
        return probe("https://datagrid." + hubSuffix + "/rest/v2/cache-managers/default/health/status");
    }

    private Response probe(String url) {
        try {
            HttpRequest req = HttpRequest.newBuilder(URI.create(url))
                    .timeout(Duration.ofSeconds(8))
                    .GET()
                    .build();
            HttpResponse<String> res = client.send(req, HttpResponse.BodyHandlers.ofString());
            return Response.status(res.statusCode())
                    .entity(res.body() == null ? "" : res.body())
                    .build();
        } catch (Exception e) {
            return Response.status(502).entity("probe-failed: " + e.getMessage()).build();
        }
    }
}
