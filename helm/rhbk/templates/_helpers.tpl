{{- define "rhbk.labels" -}}
app.kubernetes.io/name: keycloak
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{- define "rhbk.configValue" -}}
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

{{- define "rhbk.hubProxyHost" -}}
{{- /* RHBK 26 Hostname v2: when admin is a URL, hostname must be a URL too */ -}}
{{- printf "https://keycloak.%s" (include "rhbk.configValue" (list . "hub-route-suffix")) -}}
{{- end -}}

{{- define "rhbk.hubAdminHost" -}}
{{- /* Same public host as hostname — keycloak-admin.* is not on the hub edge */ -}}
{{- printf "https://keycloak.%s" (include "rhbk.configValue" (list . "hub-route-suffix")) -}}
{{- end -}}

{{- define "rhbk.exposeHost" -}}
{{- $suffixKey := printf "%s-route-suffix" .Values.config.site -}}
{{- printf "keycloak.%s" (include "rhbk.configValue" (list . $suffixKey)) -}}
{{- end -}}

{{- define "rhbk.dbHost" -}}
{{- $key := printf "postgres-host-%s" .Values.config.site -}}
{{- include "rhbk.configValue" (list . $key) -}}
{{- end -}}

{{- define "rhbk.kcCacheHost" -}}
{{- printf "kc-cache.%s" (include "rhbk.configValue" (list . "hub-route-suffix")) -}}
{{- end -}}
