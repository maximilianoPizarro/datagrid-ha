// Diagram definitions for the datagrid-ha documentation.
//
// Geometry is absolute on the 1920x1080 stage from theme.mjs; strings live in
// STRINGS so a translation only has to touch text. Every label maps to something
// in the repo: ports from the charts' Services / NetworkPolicies, weights from
// helm/edge-proxy/values.yaml, versions from docs/02-version-matrix.md.

import { COLOR, arrow, badge, card, elbow, node, panel, pill, text, wideCard } from './theme.mjs';

/* ------------------------------------------------------------------ *
 * Architecture: clients -> hub-c entry point -> two active sites ->
 * per-site persistence and monitoring
 * ------------------------------------------------------------------ */

// Columns, left to right.
const C1 = { x: 32, w: 196 }; //  clients, source of truth
const C2 = { x: 274, w: 290 }; // hub-c: control plane, entry point
const C3 = { x: 638, w: 920 }; // site-a / site-b
const C4 = { x: 1598, w: 290 }; // persistence and monitoring, per site

// site-a on top, site-b mirrored below it, so both Keycloaks face the shared
// session store that sits between them.
const SITE_Y = [118, 626];
const SITE_H = 360;

// Inside a site panel, relative to its top-left corner. The router sits on the
// middle lane and fans out like the hub does: to client-app, straight on to
// Data Grid (REST), and to Keycloak.
const S = {
  router: { x: 20, w: 168, h: 170 },
  forkX: 206,
  col: { x: 238, w: 212, h: 88 }, // client-app / Keycloak
  dg: { x: 534, w: 366, h: 196 }, // leaves room for the "Hot Rod" label left of it
  slot: { top: 22, bottom: 250 }, // card tops for the two outer lanes
  restY: 180, // middle lane
  nodeW: 80,
  nodeH: 88,
  nodeTop: 24, // container top to node top
};

const inset = 16; // panel edge to card edge
const cardW = (col) => col.w - 2 * inset;
const lanes = { top: S.slot.top + S.col.h / 2, rest: S.restY, bottom: S.slot.bottom + S.col.h / 2 };

function site(A, t, y0, label, mirror) {
  const x0 = C3.x;
  // Normal: client-app and Data Grid on the top lane, Keycloak below.
  // Mirrored: Keycloak on top (next to the session store), client-app below.
  const appLane = mirror ? lanes.bottom : lanes.top;
  const kcLane = mirror ? lanes.top : lanes.bottom;
  const lane = (r) => y0 + r;
  const cardAt = (laneY) => ({ x: x0 + S.col.x, y: y0 + laneY - S.col.h / 2, w: S.col.w, h: S.col.h });

  const router = { x: x0 + S.router.x, y: lane(S.restY) - S.router.h / 2, w: S.router.w, h: S.router.h };
  const app = cardAt(appLane);
  const kc = cardAt(kcLane);
  const dg = { x: x0 + S.dg.x, y: y0 + (mirror ? SITE_H - S.slot.top - S.dg.h : S.slot.top), w: S.dg.w, h: S.dg.h };

  // Three Data Grid nodes in a row, evenly spread across the container.
  const innerX = dg.x + 20;
  const innerW = dg.w - 40;
  const gap = (innerW - 3 * S.nodeW) / 2;
  const nodeY = dg.y + S.nodeTop;
  const nodes = [0, 1, 2].map((i) => ({ x: innerX + i * (S.nodeW + gap), y: nodeY }));
  const midY = nodeY + S.nodeH / 2;
  const cx = (n) => n.x + S.nodeW / 2;
  const arcTop = nodeY + S.nodeH + 4;
  const arcDepth = 36;

  const stateX = C4.x + inset;
  const out = router.x + router.w + 2;
  const fork = x0 + S.forkX;

  const arrows = [
    // Spoke Routes fan out from the router to the three workloads.
    arrow({ d: elbow([[out, lane(lanes.rest)], [fork, lane(lanes.rest)], [fork, lane(appLane)], [app.x - 3, lane(appLane)]]), weight: 'thin' }),
    arrow({ d: elbow([[out, lane(lanes.rest)], [fork, lane(lanes.rest)], [fork, lane(kcLane)], [kc.x - 3, lane(kcLane)]]), weight: 'thin' }),
    arrow({
      d: `M ${out},${lane(lanes.rest)} L ${dg.x - 3},${lane(lanes.rest)}`,
      weight: 'thin',
      label: t.rest,
      lx: (fork + dg.x) / 2,
      ly: lane(lanes.rest),
    }),
    // client-app talks Hot Rod to the local cluster; it never crosses the hub.
    arrow({
      d: `M ${app.x + app.w + 2},${lane(appLane)} L ${dg.x - 3},${lane(appLane)}`,
      weight: 'thin',
      label: t.hotrod,
      lx: (app.x + app.w + dg.x) / 2,
      ly: lane(appLane) + 25,
    }),
    // Replication inside the cluster: neighbours, then 0 <-> 2 underneath.
    arrow({ d: `M ${nodes[0].x + S.nodeW + 4},${midY} L ${nodes[1].x - 4},${midY}`, weight: 'link', dashed: true, both: true }),
    arrow({ d: `M ${nodes[1].x + S.nodeW + 4},${midY} L ${nodes[2].x - 4},${midY}`, weight: 'link', dashed: true, both: true }),
    arrow({
      d: `M ${cx(nodes[0])},${arcTop} C ${cx(nodes[0])},${arcTop + arcDepth} ${cx(nodes[2])},${arcTop + arcDepth} ${cx(nodes[2])},${arcTop}`,
      weight: 'link',
      dashed: true,
      both: true,
      label: t.jgroups,
      lx: cx(nodes[1]),
      ly: arcTop + 0.75 * arcDepth,
    }),
    // Out to this site's persistence / monitoring column.
    arrow({ d: `M ${dg.x + dg.w + 2},${lane(appLane)} L ${stateX - 3},${lane(appLane)}`, weight: 'thin' }),
    arrow({
      d: `M ${kc.x + kc.w + 2},${lane(kcLane)} L ${stateX - 3},${lane(kcLane)}`,
      weight: 'thin',
      label: t.jdbc,
      lx: (kc.x + kc.w + stateX) / 2 + 60,
      ly: lane(kcLane),
    }),
  ];

  const stateCard = (laneY, spec) =>
    wideCard({ x: stateX, y: lane(laneY) - 44, w: cardW(C4), h: 88, iconSize: 42, ...spec });

  const body = [
    panel({ x: x0, y: y0, w: C3.w, h: SITE_H, label }),
    card({ ...router, icon: A('openshift.svg'), iconSize: 50, name: 'OpenShift Router', role: t.spokeRouterRole }),
    wideCard({ ...app, icon: A('quarkus.svg'), iconSize: 42, name: 'client-app', role: 'HTTP 8080' }),
    wideCard({ ...kc, icon: A('keycloak-operator.png'), iconSize: 42, name: 'Keycloak 26.6', role: 'HTTPS 8443' }),
    panel({ ...dg, label: t.dgCluster, accent: COLOR.rule, tone: 'core' }),
    ...nodes.map((n, i) =>
      node({ x: n.x, y: n.y, w: S.nodeW, h: S.nodeH, icon: A('datagrid.svg'), iconSize: 34, name: `${t.node} ${i}` }),
    ),
    text({ x: innerX, y: dg.y + dg.h - 30, w: innerW, value: t.caches, cls: 'small center' }),

    // Persistence and monitoring for this site; nothing here is shared with the other one.
    panel({ x: C4.x, y: y0, w: C4.w, h: SITE_H, label: t.state }),
    stateCard(appLane, { icon: A('prometheus.svg'), name: 'Prometheus', role: t.metrics }),
    stateCard(lanes.rest, { icon: A('rhds-storage.svg'), iconSize: 26, tile: true, name: 'site-shared PVC', role: t.pvcRole }),
    stateCard(kcLane, { icon: A('postgresql.svg'), name: 'PostgreSQL', role: t.dbRole }),
  ];

  return {
    body,
    arrows,
    routerIn: { x: router.x, y: lane(lanes.rest) },
    kc,
    dg,
  };
}

function architecture(A, t) {
  const c2x = C2.x + inset;
  const c2w = cardW(C2);
  const c1x = C1.x + inset;
  const c1w = cardW(C1);

  // hub-c, top to bottom: control plane, then the entry point chain.
  const gitops = { x: c2x, y: 140, w: c2w, h: 84 };
  const acm = { x: c2x, y: 234, w: c2w, h: 84 };
  const hubRouter = { x: c2x, y: 380, w: c2w, h: 88 };
  const gateway = { x: c2x, y: 514, w: c2w, h: 88 };
  const mesh = { x: c2x, y: 612, w: c2w, h: 88 };

  const github = { x: c1x, y: 140, w: c1w, h: 150 };
  const users = { x: c1x, y: 349, w: c1w, h: 150 };
  const rest = { x: c1x, y: 509, w: c1w, h: 150 };

  const a = site(A, t, SITE_Y[0], t.siteA, false);
  const b = site(A, t, SITE_Y[1], t.siteB, true);

  // Shared Keycloak session store: lives on hub-c, drawn between the sites it serves.
  const gapTop = SITE_Y[0] + SITE_H;
  const gapMid = (gapTop + SITE_Y[1]) / 2;
  const kcX = a.kc.x + a.kc.w / 2 + 18;
  const sessFrame = { x: C3.x + 42, y: gapMid - 53, w: 470, h: 106 }; // room for the state pill
  const sessCard = { x: sessFrame.x + 184, y: sessFrame.y + 16, w: 272, h: 80 };

  const hubIn = hubRouter.y + hubRouter.h / 2;
  const gwOut = { x: gateway.x + gateway.w + 2, y: gateway.y + gateway.h / 2 };
  const forkX = (C2.x + C2.w + C3.x) / 2;
  const busX = (C1.x + C1.w + C2.x) / 2 + 4;
  const routerX = a.routerIn.x - 6;

  const arrows = [
    // GitOps: the repo is the only source Argo CD syncs from.
    arrow({ d: `M ${github.x + github.w + 2},182 L ${gitops.x - 6},182`, dashed: true }),
    // Clients always enter through the hub hostnames.
    arrow({ d: `M ${users.x + users.w + 2},${hubIn} L ${hubRouter.x - 6},${hubIn}` }),
    arrow({
      d: elbow([
        [rest.x + rest.w + 2, rest.y + rest.h / 2],
        [busX, rest.y + rest.h / 2],
        [busX, hubIn],
        [hubRouter.x - 6, hubIn],
      ]),
    }),
    // Route shim terminates TLS and hands plain HTTP to the Istio Gateway.
    arrow({
      d: `M ${hubRouter.x + hubRouter.w / 2},${hubRouter.y + hubRouter.h + 2} L ${hubRouter.x + hubRouter.w / 2},${gateway.y - 6}`,
      label: t.http80,
      lx: hubRouter.x + hubRouter.w / 2,
      ly: hubRouter.y + hubRouter.h + 17,
    }),
    // HTTPRoute backendRefs: one weight per site.
    arrow({
      d: elbow([[gwOut.x, gwOut.y], [forkX, gwOut.y], [forkX, a.routerIn.y], [routerX, a.routerIn.y]]),
      label: t.weightA,
      lx: forkX,
      ly: (gwOut.y + a.routerIn.y) / 2,
    }),
    arrow({
      d: elbow([[gwOut.x, gwOut.y], [forkX, gwOut.y], [forkX, b.routerIn.y], [routerX, b.routerIn.y]]),
      label: t.weightB,
      lx: forkX,
      ly: (gwOut.y + b.routerIn.y) / 2,
    }),
    // With remoteCache on, both Keycloaks keep their sessions in the hub store over
    // Hot Rod, through the kc-cache passthrough Route on 443 (Routes expose only 443).
    // helm/rhbk ships it off until Keycloak trusts the Data Grid certificate, so the
    // links are drawn switched off. Drop `off` when remoteCache.enabled is true.
    arrow({ d: `M ${kcX},${a.kc.y + a.kc.h + 2} L ${kcX},${sessCard.y - 3}`, weight: 'thin', off: true }),
    arrow({ d: `M ${kcX},${b.kc.y - 2} L ${kcX},${sessCard.y + sessCard.h + 3}`, weight: 'thin', off: true }),
    ...a.arrows,
    ...b.arrows,
  ];

  const legendY = 888;
  const legend = [
    arrow({ d: `M 58,${legendY + 42} L 112,${legendY + 42}` }),
    arrow({ d: `M 300,${legendY + 42} L 354,${legendY + 42}`, dashed: true }),
  ];

  return {
    title: t.title,
    subtitle: t.subtitle,
    caption: t.caption,
    arrows: [...arrows, ...legend],
    body: [
      panel({ x: C1.x, y: 118, w: C1.w, h: 188, label: t.source }),
      card({ ...github, icon: A('github.svg'), iconSize: 36, tile: true, name: 'GitHub', role: t.githubRole }),

      panel({ x: C1.x, y: 327, w: C1.w, h: 348, label: t.clients }),
      card({ ...users, icon: A('rhds-community-people.svg'), iconSize: 36, tile: true, name: t.users, role: t.usersRole }),
      card({ ...rest, icon: A('rhds-api.svg'), iconSize: 36, tile: true, name: t.restClients, role: t.restRole }),

      panel({ x: C2.x, y: 118, w: C2.w, h: 216, label: t.control }),
      wideCard({ ...gitops, icon: A('openshift-gitops.png'), iconSize: 44, name: 'OpenShift GitOps', role: t.gitopsRole }),
      wideCard({ ...acm, icon: A('acm.svg'), iconSize: 44, name: 'ACM 2.17', role: t.acmRole }),

      panel({ x: C2.x, y: 358, w: C2.w, h: 358, label: t.entry }),
      wideCard({ ...hubRouter, icon: A('openshift.svg'), iconSize: 44, name: 'OpenShift Router', role: t.shimRole }),
      wideCard({ ...gateway, icon: A('connectivity-link.png'), iconSize: 44, name: 'Connectivity Link', role: t.gatewayRole }),
      wideCard({ ...mesh, icon: A('openshift-service-mesh.svg'), iconSize: 44, name: 'Service Mesh 3', role: t.meshRole }),

      ...a.body,
      ...b.body,

      panel({ ...sessFrame, label: t.sessions, accent: COLOR.gold }),
      pill({ x: sessFrame.x + 18, y: sessCard.y + 22, text: t.sessionsState, tone: 'plain' }),
      wideCard({ ...sessCard, icon: A('datagrid.svg'), iconSize: 40, name: 'kc-sessions', role: t.sessionsRole }),
      badge({ x: a.dg.x + a.dg.w / 2, y: gapMid, text: t.noXsite }),

      // Failover is a weight change in Git, not a data move.
      panel({ x: C1.x, y: 742, w: C2.x + C2.w - C1.x, h: 120, label: t.failover }),
      text({ x: C1.x + 24, y: 762, w: C2.x + C2.w - C1.x - 48, value: t.failoverNote, cls: 'body' }),
      pill({ x: C1.x + 24, y: 814, text: 'siteA.weight: 100' }),
      pill({ x: C1.x + 220, y: 814, text: 'siteB.weight: 0' }),

      panel({ x: C1.x, y: legendY, w: C2.x + C2.w - C1.x, h: 98, label: t.legend }),
      text({ x: 124, y: legendY + 31, w: 160, value: t.legendTraffic, cls: 'body' }),
      text({ x: 372, y: legendY + 31, w: 180, value: t.legendSync, cls: 'body' }),
      `<div class="edge-label" style="left:85px;top:${legendY + 72}px">50 %</div>`,
      text({ x: 124, y: legendY + 61, w: 160, value: t.legendWeight, cls: 'body' }),
      `<div class="edge-label" style="left:327px;top:${legendY + 72}px">HTTP 80</div>`,
      text({ x: 372, y: legendY + 61, w: 180, value: t.legendPort, cls: 'body' }),
    ].join('\n'),
  };
}

/* ------------------------------------------------------------------ *
 * Strings
 * ------------------------------------------------------------------ */

export const STRINGS = {
  en: {
    architecture: {
      title: 'datagrid-ha Architecture',
      subtitle:
        'Red Hat Data Grid in high availability on three OpenShift 4.22 clusters · hub-c balances two active sites 50 / 50',
      caption:
        'Each site keeps its own app Data Grid and PostgreSQL, where Keycloak persists its sessions. kc-sessions on hub-c is deployed, but remoteCache stays off until Keycloak trusts its TLS certificate.',
      source: 'Source of truth',
      clients: 'Clients',
      control: 'Control plane · hub-c',
      entry: 'Entry point · hub-c',
      siteA: 'site-a · OpenShift 4.22 · active',
      siteB: 'site-b · OpenShift 4.22 · active',
      dgCluster: 'Data Grid 8.6 · datagrid-cluster',
      state: 'Persistence · monitoring',
      sessions: 'hub-c · Keycloak sessions',
      sessionsState: 'remoteCache off',
      sessionsRole: 'Hot Rod · Route 443',
      failover: 'Failover',
      legend: 'Legend',
      githubRole: 'Helm charts',
      users: 'Web users',
      usersRole: 'browser · OIDC',
      restClients: 'REST clients',
      restRole: 'Data Grid REST',
      gitopsRole: '5 ApplicationSets',
      acmRole: 'Placement · 2 sites',
      shimRole: 'edge TLS · 443',
      gatewayRole: 'AuthPolicy · OIDC',
      meshRole: 'Istio · TLS to 443',
      spokeRouterRole: 'HTTPS 443',
      node: 'node',
      caches: 'sessions · oidc-tokens · owners = 2',
      metrics: 'metrics 11223',
      pvcRole: 'RWO · 1 Gi',
      dbRole: 'Keycloak DB',
      http80: 'HTTP 80',
      weightA: '50 %',
      weightB: '50 %',
      rest: 'REST 11222',
      hotrod: 'Hot Rod',
      jgroups: 'JGroups 7800',
      jdbc: 'JDBC 5432',
      noXsite: 'app Data Grid · no cross-site replication',
      failoverNote:
        'Drain a site by setting its weight to 0 in helm/edge-proxy/values.yaml. Argo CD syncs the HTTPRoute; the drained site keeps its pods running.',
      legendTraffic: 'client traffic',
      legendSync: 'replication · sync',
      legendWeight: 'HTTPRoute weight',
      legendPort: 'protocol · port',
    },
  },
};

export const DIAGRAMS = [{ id: 'architecture', key: 'architecture', build: architecture }];
