package com.datagridha.clientapp;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Alternative;
import jakarta.annotation.Priority;

@Alternative
@Priority(1)
@ApplicationScoped
public class NoopAppCacheService implements AppCacheService {

    @Override
    public void touch(String username, String name, String email, String site) {
        // no-op
    }

    @Override
    public boolean lastWriteOk() {
        return true;
    }

    @Override
    public String lastDetail() {
        return "cache-disabled";
    }
}
