package com.datagridha.clientapp;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;

/** CDI stub for tests when HotRodAppCacheService is excluded. */
public class TestAppCacheService {

    @Produces
    @ApplicationScoped
    AppCacheService appCacheService() {
        return new AppCacheService() {
            @Override
            public void touch(String username, String name, String email, String site) {
            }

            @Override
            public boolean lastWriteOk() {
                return true;
            }

            @Override
            public String lastDetail() {
                return "test-stub";
            }
        };
    }
}
