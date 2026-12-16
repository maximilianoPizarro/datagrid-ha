{{/*
  Snippet de referencia — copiado en cada chart como define "<chart>.configValue".
  Uso: {{ include "edge-proxy.configValue" (list . "hub-route-suffix") }}
  Con config.useDevDefaults=true usa config.devDefaults (helm template / CI).
*/}}
{{- define "EXAMPLE.configValue" -}}
{{- $root := index . 0 -}}
{{- $key := index . 1 -}}
{{- if $root.Values.config.useDevDefaults -}}
{{- required (printf "config.devDefaults.%s required" $key) (index $root.Values.config.devDefaults $key) -}}
{{- else -}}
{{- $ns := $root.Values.config.secretNamespace -}}
{{- $name := $root.Values.config.secretName -}}
{{- $s := lookup "v1" "Secret" $ns $name -}}
{{- if or (not $s) (not $s.data) -}}
{{- fail (printf "Secret %s/%s not found. Apply config/datagrid-ha-config.secret.yaml on this cluster first." $ns $name) -}}
{{- end -}}
{{- $raw := index $s.data $key -}}
{{- if not $raw -}}
{{- fail (printf "Secret %s/%s missing key %q" $ns $name $key) -}}
{{- end -}}
{{- $raw | b64dec -}}
{{- end -}}
{{- end -}}
