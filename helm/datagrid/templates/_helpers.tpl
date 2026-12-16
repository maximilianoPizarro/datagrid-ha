{{- define "datagrid.labels" -}}
app.kubernetes.io/name: {{ .Values.clusterName }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
helm.sh/chart: {{ .Chart.Name }}-{{ .Chart.Version }}
{{- end }}
