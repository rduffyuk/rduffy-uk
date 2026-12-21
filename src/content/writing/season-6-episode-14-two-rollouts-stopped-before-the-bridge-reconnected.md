---
title: "Two Rollouts Stopped Before the Bridge Reconnected"
description: "Rotating the shared Synapse and WhatsApp bridge credentials stopped twice: first on Kubernetes secretName schema validation at Flux dry-run, then on malformed YAML escaping inside the SealedSecret while the old pod kept serving."
pubDatetime: "2026-08-07"
shippingDatetime: 2026-12-21T08:30:00Z
author: Ryan Duffy
episode: 14
draft: false
image: /images/blog/s6e14/hero.png
imageAlt: "On a sunlit Dutch brick canal quay beside a white-painted iron bascule bridge, the protagonist holds two matching brass bridge keys while looking up at the glass-walled signal control house."
series: "Season 6: Rootweaver"
---

*Engineering journal · 7 August 2026*

![On a sunlit Dutch brick canal quay beside a white-painted iron bascule bridge, the protagonist holds two matching brass bridge keys while looking up at the glass-walled signal control house.](/images/blog/s6e14/hero.png)

In Episode 13, new private human rooms gained end-to-end encryption by default while operational bridge rooms deliberately stayed on their existing plaintext integration contract. Under VW-1479 — Matrix WhatsApp appservice credential rotation, the next job on 7 August 2026 was rotating the shared credential pair (`AS_TOKEN` and `HS_TOKEN`) between the [mautrix WhatsApp bridge](https://docs.mau.fi/bridges/go/whatsapp/index.html) and the Synapse homeserver, removing plaintext tokens from Matrix GitOps configuration in the process.

Both sides had to agree on the new registration and secrets at once. Encrypting the pair inside GitOps protected the credentials at rest, yet the workloads still had to mount, parse, render, and authenticate with them. Before the bridge reconnected cleanly, two rollouts stopped at two completely different boundaries in that chain.

For the Kubernetes Secret volume specification that caught the first rollout at dry-run time, see [Kubernetes Secret volumes](https://kubernetes.io/docs/concepts/storage/volumes/#secret).

## The first rejection protected the running system

Rotating an application-service credential pair in Kubernetes touches two different YAML shapes at the same time. In `infrastructure/matrix/02-synapse-deployment.yaml` (commit `aa392255ee16`), Synapse mounts `whatsapp-registration.yaml` inside a `projected` volume source — where Kubernetes genuinely uses the `name:` field for a secret source.

```yaml
        - name: appservice-registrations
          projected:
            sources:
              - secret:
                  name: mautrix-whatsapp-appservice
                  items:
                    - key: whatsapp-registration.yaml
                      path: whatsapp-registration.yaml
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Declare a Kubernetes <code class="tok-env">projected</code> volume combining multiple registration sources into one directory for Synapse.</li><li>Inside <code class="tok-env">projected.sources[].secret</code>, the API schema uses <code class="tok-env">name</code> to reference <code class="tok-env">mautrix-whatsapp-appservice</code>.</li><li>Project only <code class="tok-path">whatsapp-registration.yaml</code> from the Secret rather than exposing <code class="tok-env">AS_TOKEN</code> or <code class="tok-env">HS_TOKEN</code> keys directly to Synapse.</li></ol></details>

In `infrastructure/matrix/bridges/mautrix-whatsapp/statefulset.yaml`, however, the bridge's `registration` volume was a standalone `secret:` volume rather than a `projected` source. The first rollout copied `name: mautrix-whatsapp-appservice` there instead of `secretName: mautrix-whatsapp-appservice`. Flux's server-side dry-run rejected the manifest before any pod changed, and commit `0a7a6eab8d4b` fixed that single field.

```yaml
        - name: config-template
          configMap:
            name: mautrix-whatsapp-config
        - name: registration
          secret:
            secretName: mautrix-whatsapp-appservice
            items:
              - key: whatsapp-registration.yaml
                path: whatsapp-registration.yaml
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Mount the bridge configuration template from ConfigMap <code class="tok-env">mautrix-whatsapp-config</code>.</li><li>In a standard <code class="tok-env">volumes[].secret</code> block, Kubernetes requires <code class="tok-env">secretName</code> rather than <code class="tok-env">name</code>; using <code class="tok-env">name</code> caused Flux dry-run to fail closed before scheduling a pod.</li><li>Extract <code class="tok-path">whatsapp-registration.yaml</code> so the bridge's init container can stage the registration file beside its rendered config.</li></ol></details>

That first stop was a clean containment boundary: the proposed resource failed Kubernetes API shape validation before any running container ever saw the rotation.

<figure class="flow"><figcaption>Three distinct boundaries between an encrypted SealedSecret and a live authenticated bridge</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>API shape</b><small>Flux dry-run checks secretName</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>YAML &amp; render</b><small>Synapse parse + sed env tokens</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Auth &amp; bridge</b><small>HTTP 200 probe + reconnect</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>
<script is:inline src="/images/blog/s6e14/flow-motion.js"></script>

## The second stop: valid Kubernetes YAML, unparseable registration YAML

Once `secretName` passed Flux dry-run, the second rollout advanced into pod creation — and stopped one layer deeper. Inside the [Sealed Secrets](https://github.com/bitnami-labs/sealed-secrets) payload `mautrix-whatsapp-appservice`, `whatsapp-registration.yaml` contained invalid YAML escaping. Kubernetes accepted the Secret and Deployment manifests, yet the replacement Synapse pod could not parse the mounted registration file at startup.

Because Synapse's readiness probe prevented the broken replacement from taking traffic, the prior Synapse pod stayed up and continued serving while commit `2c8e744dcba5` corrected the YAML escaping inside the sealed registration (merged as `a00e0289e469`). That contrast between the first and second stops is worth keeping in mind: API schema acceptance proves Kubernetes can mount a file, not that the application reading that file can parse it.

On the bridge side, `mautrix-whatsapp` does not read tokens directly out of `whatsapp-registration.yaml` alone — its `config-renderer` init container copies the template ConfigMap and substitutes `AS_TOKEN` and `HS_TOKEN` from `secretKeyRef` environment variables before the main container boots.

```yaml
      initContainers:
        - name: config-renderer
          image: alpine:3.19
          command: ['sh', '-c']
          args:
            - |
              cp /config-template/config.yaml /data/config.yaml
              sed -i "s/\${POSTGRES_PASSWORD}/$POSTGRES_PASSWORD/g" /data/config.yaml
              sed -i "s/\${WHATSAPP_AS_TOKEN}/$WHATSAPP_AS_TOKEN/g" /data/config.yaml
              sed -i "s/\${WHATSAPP_HS_TOKEN}/$WHATSAPP_HS_TOKEN/g" /data/config.yaml
              cp /registration-template/whatsapp-registration.yaml /data/registration.yaml
          env:
            - name: POSTGRES_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: matrix-postgres-credentials
                  key: password
            - name: WHATSAPP_AS_TOKEN
              valueFrom:
                secretKeyRef:
                  name: mautrix-whatsapp-appservice
                  key: AS_TOKEN
            - name: WHATSAPP_HS_TOKEN
              valueFrom:
                secretKeyRef:
                  name: mautrix-whatsapp-appservice
                  key: HS_TOKEN
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Run <code class="tok-env">config-renderer</code> before <code class="tok-env">mautrix-whatsapp</code> starts so rendered credentials stay in an ephemeral <code class="tok-env">emptyDir</code> volume (<code class="tok-path">/data</code>) rather than Git.</li><li>Inject <code class="tok-env">WHATSAPP_AS_TOKEN</code> and <code class="tok-env">WHATSAPP_HS_TOKEN</code> from the same <code class="tok-env">mautrix-whatsapp-appservice</code> SealedSecret that supplies Synapse's registration file.</li><li>Copy <code class="tok-path">whatsapp-registration.yaml</code> alongside <code class="tok-path">config.yaml</code> so both sides of the appservice handshake share one rotated source of truth.</li></ol></details>

![Over-the-shoulder view of the protagonist looking across the sunlit Dutch canal toward the opposite brick bridge-house as a copper signal lamp glows green.](/images/blog/s6e14/inline-01.png)

## A receipt for each side — and an unexpected image variable

With `a00e0289e469` reconciled on 7 August 2026, the implementation report records Flux `matrix` Kustomization ready, Synapse Deployment generation `31` ready (`1/1`), and `mautrix-whatsapp` StatefulSet generation `15` ready (`1/1`). A direct, non-mutating Synapse application-service authentication check returned HTTP `200` for the new token, and both bridge startup and WhatsApp reconnection completed. Token values and hashes were deliberately omitted from the report.

Restarting the `mautrix-whatsapp` StatefulSet also surfaced an independent variable. Because `statefulset.yaml` referenced `dock.mau.dev/mautrix/whatsapp:latest` with `imagePullPolicy: Always`, the pod restart pulled a newer upstream build and automatically ran a portal identifier migration. That matters for change attribution: when a pod restart pulls a new container image at the same time you rotate credentials, you cannot attribute every post-restart behaviour change to credential rotation alone. Pinning the bridge image to a reviewed digest or version tag was recorded as a separate residual-risk follow-up.

## Why split packaging, parsing, and authentication checks matter

During a credential rotation, a secret is touched in three distinct ways: the Kubernetes volume or `secretKeyRef` declaration, the rendered file or environment variable inside the pod, and the live authentication handshake between the two services. Consider a synthetic rollout diagnostic matrix showing why each gate catches a different class of defect:

| Failure boundary (synthetic diagnostic) | Symptom observed | Whether live service changed | Receipt needed to clear |
| --- | --- | --- | --- |
| Volume field typo (`name` vs `secretName`) | Flux dry-run schema error | **No** — rejected before pod creation | Flux `Kustomization` Ready on final SHA |
| Malformed YAML escaping inside Secret | New pod fails startup; old generation keeps serving | **No** — readiness probe holds traffic on prior pod | Replacement Deployment/StatefulSet generation Ready (`1/1`) |
| Stale or mismatched `AS_TOKEN` / `HS_TOKEN` | Both pods Ready, bridge requests fail auth | **Partial** — new pods run without working bridge | Non-mutating HTTP `200` appservice auth probe + reconnect |
| Mutable `:latest` image tag on restart | Bridge pulls newer image &amp; migrates DB | **Yes** — new code + rotated credentials | Pin image digest separately before/after rotation |

Notice how old-pod containment can mask a broken rollout if you only curl an endpoint without checking workload generations. When a new Deployment generation fails readiness, the previous generation continues answering requests with the old credentials. Checking the observed generation (`31` on Synapse, `15` on `mautrix-whatsapp`) together with the non-mutating HTTP `200` probe on the *new* token is what proves the rotation actually took effect.

## What changed in GitOps — and what stayed out of Git

Before `aa392255ee16`, the WhatsApp registration lived in a plaintext ConfigMap (`registration-configmap.yaml`) alongside other bridge registrations. Deleting that plaintext ConfigMap and moving both `whatsapp-registration.yaml` and the bridge's `AS_TOKEN` / `HS_TOKEN` keys into `mautrix-whatsapp-appservice` meant every consumer read from one encrypted SealedSecret while Git stored only ciphertext. Even so, keeping the registration's YAML syntax valid *before* sealing is critical, because sealed ciphertext cannot be linted for inner YAML escaping until the in-cluster controller decrypts it and Synapse tries to load it.

Three practical habits from this rotation carried forward:

1. **Verify Kubernetes volume schema (`name` vs `secretName`) against the exact volume type.** A `projected` volume source uses `name:`, whereas a standalone `secret:` volume uses `secretName:`.
2. **Pair workload generation checks with a non-mutating auth probe.** Never treat an HTTP `200` alone as proof that a rotation landed if the old pod is still serving traffic.
3. **Pin container digests before rotating secrets.** Otherwise a routine restart on a `:latest` tag mixes code and schema migrations into the same change window.

For future rotations, collecting all three receipts — API acceptance, clean application startup on the intended generation, and live authentication from the newly wired integration — keeps each layer falsifiable without exposing secret material.

Next, Episode 15 returns to a service where the replacement pod and the existing worker both needed the exact same exclusive lease at once.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Application service</h3><p>A Matrix integration registered with a homeserver via <code class="tok-env">AS_TOKEN</code> and <code class="tok-env">HS_TOKEN</code> so it can bridge rooms and events.</p><a href="https://spec.matrix.org/latest/application-service-api/">Matrix Application Service API</a></section><section class="term"><h3>SealedSecret</h3><p>An asymmetric-encrypted Kubernetes manifest that can be stored safely in GitOps and decrypted only by the in-cluster controller.</p><a href="https://github.com/bitnami-labs/sealed-secrets">Bitnami Sealed Secrets</a></section><section class="term"><h3>Projected volume</h3><p>A Kubernetes volume type that maps multiple Secrets or ConfigMaps into one directory; unlike standalone Secret volumes, its Secret source uses <code class="tok-env">name</code> rather than <code class="tok-env">secretName</code>.</p><a href="https://kubernetes.io/docs/concepts/storage/volumes/#secret">Kubernetes Secret volumes</a></section></details>
