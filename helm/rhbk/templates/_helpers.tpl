{{- define "rhbk.labels" -}}
app.kubernetes.io/name: keycloak
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}
