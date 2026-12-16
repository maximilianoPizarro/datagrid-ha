{{- define "edge-proxy.labels" -}}
app.kubernetes.io/name: edge-proxy
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}
