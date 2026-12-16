# Hostname-from-Secret Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Paso 1 reduces to one Secret applied on three clusters; Helm `lookup` builds all hostnames; shared CM/PVC chart on both sites; active/passive stays edge weights.

**Architecture:** Shared helper pattern per chart (`config.secretName/Namespace` + `lookup` + `b64dec`). Site charts set `config.site`. Optional `config.useDevDefaults` for offline `helm template`. Keep `applicationset-instance.yaml`.

**Tech Stack:** Helm 3 lookup, OpenShift Secret/Namespace, Argo CD ApplicationSet.

## Global Constraints

- Secret name `datagrid-ha-config`, namespace `datagrid-ha-system`
- Same Secret on hub + site-a + site-b
- No password keys in this Secret
- Active/passive = edge weights only
- Shared CM/PVC = same specs both sites, no data sync
- Keep credential `CHANGE_ME_*`

---

### Task 1: Config Secret manifest
### Task 2: Shared Helm config helper pattern + wire edge-proxy, datagrid, rhbk, client-app, acm-governance
### Task 3: helm/site-shared + ApplicationSet entries
### Task 4: Rewrite Paso 1 runbook + README note
### Task 5: Verify grep/template + commit

(See spec `docs/superpowers/specs/2026-12-16-hostname-secret-config-design.md` for full detail.)
