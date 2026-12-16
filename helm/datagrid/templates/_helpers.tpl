{{- define "datagrid.labels" -}}
app.kubernetes.io/name: {{ .Values.clusterName }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}

{{- define "datagrid.configValue" -}}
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

{{- define "datagrid.exposeHost" -}}
{{- if .Values.expose.hostPrefix -}}
{{- printf "%s.%s" .Values.expose.hostPrefix (include "datagrid.configValue" (list . "hub-route-suffix")) -}}
{{- else -}}
{{- $suffixKey := printf "%s-route-suffix" .Values.config.site -}}
{{- printf "datagrid.%s" (include "datagrid.configValue" (list . $suffixKey)) -}}
{{- end -}}
{{- end -}}
