# Documentation diagrams

Source for the figures in `docs/images`. Each PNG is generated from here, so a figure is
reviewed as code and regenerated instead of being edited as a binary. The visual language
(palette, Red Hat typography, cards, panels, connectors) is adapted from
`tools/diagrams` in [oil-and-gas-edge](https://github.com/maximilianoPizarro/oil-and-gas-edge),
so both projects' figures look like one set.

## Render

```bash
node tools/diagrams/render.mjs                 # every diagram, every language in STRINGS
node tools/diagrams/render.mjs architecture    # just one
SCALE=1 node tools/diagrams/render.mjs         # 1920x1080 instead of 3840x2160
```

Output lands in `docs/images/<id>-<lang>.png`. The stage is 1920x1080 (16:9), rendered at
device scale 2.

Requirements:

- Node 18 or later, for the built-in `fetch`.
- Chrome, Chromium or Edge. The script looks in the usual places; set `CHROME_PATH` otherwise.
- Network access on the first run only, to fill the font cache.

## Layout

| File | Holds |
| --- | --- |
| `theme.mjs` | Stage size, palette, CSS, and the card / node / panel / pill / badge / arrow primitives |
| `diagrams.mjs` | Geometry for each diagram and its strings |
| `render.mjs` | Font cache, HTML assembly, and the headless screenshot |
| `assets/` | Product marks, credited in [`docs/images/ATTRIBUTION.md`](../../docs/images/ATTRIBUTION.md) |
| `.cache/` | Downloaded fonts and the generated HTML. Gitignored. |

## Keeping the architecture figure honest

Every label maps to the repo, so update the figure in the same change as the chart:

| Label | Comes from |
| --- | --- |
| `50 %` on each hub branch | `helm/edge-proxy/values.yaml` → `backends.siteA/B.weight` |
| `HTTP 80`, `edge TLS · 443` | `helm/edge-proxy/templates/gateway.yaml`, `router-shim.yaml` |
| `AuthPolicy · OIDC` | `helm/edge-proxy/templates/authpolicy-client-app.yaml` (`authPolicy.enabled`) |
| `HTTP 8080`, `HTTPS 8443`, `REST 11222` | `helm/client-app`, `helm/rhbk`, Infinispan `expose` Route |
| `JGroups 7800`, `metrics 11223` | `helm/datagrid/templates/pdb-networkpolicy.yaml` |
| `owners = 2`, cache names | `helm/datagrid/templates/caches.yaml` |
| `kc-sessions`, `Hot Rod · Route 443`, `remoteCache off` (grey dotted links) | `helm/datagrid/values-hub-sessions.yaml` (`expose` Route `kc-cache`), `helm/rhbk/values.yaml` → `remoteCache.port`, `remoteCache.enabled` |
| `5 ApplicationSets` | `applicationset-instance.yaml` |

To translate, add `STRINGS.es.architecture` with the same keys; the renderer then writes
`architecture-es.png` alongside the English figure.

Keep new marks in `assets/` and add a row to the attribution table in the same commit.
