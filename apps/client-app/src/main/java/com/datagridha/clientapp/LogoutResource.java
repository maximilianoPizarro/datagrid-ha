package com.datagridha.clientapp;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

@Path("/logout")
public class LogoutResource {

    @ConfigProperty(name = "app.hub-suffix")
    String hubSuffix;

    @ConfigProperty(name = "app.logout-client-id")
    String clientId;

    @GET
    public Response logout() {
        String appUrl = "https://app." + hubSuffix + "/";
        String logout = "https://keycloak." + hubSuffix
                + "/realms/datagrid/protocol/openid-connect/logout"
                + "?client_id=" + URLEncoder.encode(clientId, StandardCharsets.UTF_8)
                + "&post_logout_redirect_uri=" + URLEncoder.encode(appUrl, StandardCharsets.UTF_8);
        String cookie = "jwt=; Domain=app." + hubSuffix + "; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
        return Response.seeOther(URI.create(logout))
                .header("Set-Cookie", cookie)
                .build();
    }
}
