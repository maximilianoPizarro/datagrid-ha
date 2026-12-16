package com.datagridha.clientapp;

public interface AppCacheService {

    void touch(String username, String name, String email, String site);

    boolean lastWriteOk();

    String lastDetail();
}
