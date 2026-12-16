package com.datagridha.clientapp;

import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.MediaType;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.util.LinkedHashMap;
import java.util.Map;

@Path("/whoami")
public class WhoamiResource {

    @Inject
    AppCacheService appCache;

    @Inject
    HttpHeaders headers;

    @ConfigProperty(name = "app.site")
    String site;

    @GET
    @Produces(MediaType.APPLICATION_JSON)
    public Map<String, String> whoami() {
        String username = header("x-auth-username");
        String name = header("x-auth-name");
        String email = header("x-auth-email");
        if (username != null && !username.isBlank() && !"-".equals(username)) {
            appCache.touch(username, name, email, site);
        }
        Map<String, String> body = new LinkedHashMap<>();
        body.put("username", username == null ? "" : username);
        body.put("name", name == null ? "" : name);
        body.put("email", email == null ? "" : email);
        return body;
    }

    private String header(String name) {
        return headers.getHeaderString(name);
    }
}
