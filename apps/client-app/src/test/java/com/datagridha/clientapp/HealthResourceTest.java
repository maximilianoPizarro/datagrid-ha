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
