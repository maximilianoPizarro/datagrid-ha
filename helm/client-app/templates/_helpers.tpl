{{/*
Nombre canónico del chart.
*/}}
{{- define "client-app.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" }}
{{- end }}

{{/*
Nombre completo del release.
*/}}
{{- define "client-app.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- $name := default .Chart.Name .Values.nameOverride }}
{{- if contains $name .Release.Name }}
{{- .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}
{{- end }}

{{/*
Labels estándar.
*/}}
{{- define "client-app.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
{{ include "client-app.selectorLabels" . }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
app.kubernetes.io/version: {{ .Values.image.tag | quote }}
{{- end }}

{{/*
Selector labels.
*/}}
{{- define "client-app.selectorLabels" -}}
app.kubernetes.io/name: {{ include "client-app.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "client-app.configValue" -}}
{{- $root := index . 0 -}}
{{- $key := index . 1 -}}
{{- if $root.Values.config.useDevDefaults -}}
{{- required (printf "config.devDefaults.%s required" $key) (index $root.Values.config.devDefaults $key) -}}
{{- else -}}
{{- $ns := $root.Values.config.secretNamespace -}}
{{- $name := $root.Values.config.secretName -}}
{{- $s := lookup "v1" "Secret" $ns $name -}}
{{- if or (not $s) (not $s.data) -}}
{{- fail (printf "Secret %s/%s not found. Apply config/datagrid-ha-config.yaml on this cluster first." $ns $name) -}}
{{- end -}}
{{- $raw := index $s.data $key -}}
{{- if not $raw -}}
{{- fail (printf "Secret %s/%s missing key %q" $ns $name $key) -}}
{{- end -}}
{{- $raw | b64dec -}}
{{- end -}}
{{- end -}}

{{- define "client-app.hubSuffix" -}}
{{- include "client-app.configValue" (list . "hub-route-suffix") -}}
{{- end -}}

{{- define "client-app.authServerUrl" -}}
{{- printf "https://keycloak.%s/realms/datagrid" (include "client-app.hubSuffix" .) -}}
{{- end -}}

{{- define "client-app.hubKeycloakUrl" -}}
{{- printf "https://keycloak.%s/admin/" (include "client-app.hubSuffix" .) -}}
{{- end -}}

{{- define "client-app.hubKeycloakProbeUrl" -}}
{{- printf "https://keycloak.%s/realms/master" (include "client-app.hubSuffix" .) -}}
{{- end -}}

{{- define "client-app.hubDatagridUrl" -}}
{{- printf "https://datagrid.%s/rest/v2/cache-managers/default/health/status" (include "client-app.hubSuffix" .) -}}
{{- end -}}

{{- define "client-app.hubAppUrl" -}}
{{- printf "https://app.%s/" (include "client-app.hubSuffix" .) -}}
{{- end -}}

{{- define "client-app.routeHost" -}}
{{- $suffixKey := printf "%s-route-suffix" .Values.config.site -}}
{{- printf "app.%s" (include "client-app.configValue" (list . $suffixKey)) -}}
{{- end -}}

{{- define "client-app.siteDisplay" -}}
{{- .Values.config.site | default .Release.Name -}}
{{- end -}}
