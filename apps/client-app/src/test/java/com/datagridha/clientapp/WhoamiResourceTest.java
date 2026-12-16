package com.datagridha.clientapp;

import io.quarkus.test.junit.QuarkusTest;
import org.junit.jupiter.api.Test;

import static io.restassured.RestAssured.given;
import static org.hamcrest.CoreMatchers.is;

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
