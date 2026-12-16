FROM maven:3.9-eclipse-temurin-21 AS build
ARG CACHEBUST=1
WORKDIR /build
COPY pom.xml .
COPY src ./src
RUN echo "cachebust=$CACHEBUST" && mvn -q -DskipTests package

FROM registry.access.redhat.com/ubi9/openjdk-21-runtime:1.21
ENV LANGUAGE='en_US:en'
COPY --from=build --chown=185 /build/target/quarkus-app/lib/ /deployments/lib/
COPY --from=build --chown=185 /build/target/quarkus-app/*.jar /deployments/
COPY --from=build --chown=185 /build/target/quarkus-app/app/ /deployments/app/
COPY --from=build --chown=185 /build/target/quarkus-app/quarkus/ /deployments/quarkus/
EXPOSE 8080
USER 185
ENTRYPOINT ["java","-jar","/deployments/quarkus-run.jar"]
