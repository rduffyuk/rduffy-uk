---
title: "A Practice Namespace Still Needs Real Walls"
description: "How Rootweaver built an isolated CKA practice namespace on a shared K3s cluster with eight Flux-owned boundary resources—Pod Security Admission v1.35, zero-quota PVC/GPU/LoadBalancer bans, default-deny NetworkPolicies, least-privilege RBAC, and live allow-versus-deny impersonation proofs."
pubDatetime: "2026-08-22"
shippingDatetime: 2027-01-02T14:04:25Z
author: Ryan Duffy
episode: 20
draft: false
image: /images/blog/s6e20/hero.png
imageAlt: "Inside a brutalist concrete hydraulic testing basin beneath overcast clerestory light, the protagonist stands on a wet catwalk locking an iron bar across a bolted steel sluice gate that encloses a calm teal inner basin safely separate from wider dark channels beyond."
series: "Season 6: Rootweaver"
---

*Engineering journal · 22 August 2026*

![Inside a brutalist concrete hydraulic testing basin beneath overcast clerestory light, the protagonist stands on a wet catwalk locking an iron bar across a bolted steel sluice gate that encloses a calm teal inner basin safely separate from wider dark channels beyond.](/images/blog/s6e20/hero.png)

In Episode 19, six merge requests and a six-session fault matrix proved how an interactive terminal could run inside a governed authority boundary under VW-1394 — Governed Interactive Terminal Handoff. That episode stayed on macOS and Linux developer hosts. On 22 August, the exact same habit moved onto the shared Rootweaver K3s cluster for hands-on Kubernetes study under VW-1492 — CKA Lab Environment.

Creating a blank `cka-lab` namespace takes two seconds. Treating a blank namespace on a shared production-adjacent cluster as a safe training environment is how an accidental `NodePort`, a stray persistent volume claim, or a misconfigured RBAC binding turns exam revision into a real incident. I wanted a single GitOps-owned learning boundary where a learner could create, inspect, break, and delete ordinary namespaced workloads imperatively, while every neighbouring namespace, node resource, GPU, load balancer, and outer network path stayed firmly refused.

<figure class="flow" id="s6e20-mechanism" aria-label="Mechanism diagram"><div class="flow-track"><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3z"/></svg>Flux safety boundary</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h16v10H4z M8 7v10 M16 7v10"/></svg>Quota &amp; PSA walls</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14 M12 5l7 7-7 7"/></svg>Allow + deny proofs</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16 M9 6v12 M15 6v12 M6 18h12"/></svg>Clean zero baseline</div></div><figcaption>Flux owns only the eight static boundary resources inside cka-lab. Exercise pods stay disposable and imperative, live impersonation tests verify both allowed and denied actions, and cleanup returns ResourceQuota usage to zero.</figcaption><button type="button" class="motion-button" data-flow-motion aria-pressed="false" hidden>Pause motion</button></figure>

<script is:inline src="/images/blog/s6e20/flow-motion.js"></script>

## Eight managed walls, zero managed homework

The first design decision was ownership. In GitOps, letting Flux manage every exercise Pod defeats the point of practicing imperative `kubectl` troubleshooting, because reconciliation keeps fighting the learner. Conversely, leaving the namespace policy unmanaged invites silent drift the first time someone adjusts a limit during a lab.

GitOps merge request `!386` (feature commit `fda5d7d3`, merged to protected `main` as `fc6999e3`) therefore split ownership cleanly in `clusters/homelab/cka-lab.yaml`. Flux reconciles `./infrastructure/cka-lab` every 10 minutes with `prune: true` and `wait: true`, owning exactly eight boundary resources: the `Namespace`, `ResourceQuota`, `LimitRange`, `ServiceAccount`, `Role`, `RoleBinding`, and two `NetworkPolicy` objects. Everything created during an actual study mission stays imperative and disposable inside `cka-lab`.

The namespace itself enforces Kubernetes [Pod Security Admission](https://kubernetes.io/docs/concepts/security/pod-security-admission/) at version `v1.35`. Enforcing `baseline` blocks privileged containers, `hostPath` volumes, host networking, and dangerous Linux capabilities while still permitting standard lab images such as upstream NGINX that listen on port 80 as root. Setting `audit` and `warn` to `restricted` adds useful exam-aligned feedback whenever a manifest omits `runAsNonRoot` or drops fewer capabilities than hardened production pods would.

**Historical source excerpt.** `infrastructure/cka-lab/namespace.yaml` in `rootweaver-gitops` at `fda5d7d3` (MR `!386`), lines 1–19.

```yaml
# VW-1492: shared-cluster CKA practice is intentionally namespaced. Destructive
# kubeadm, node, runtime, storage and NetworkPolicy-authoring drills run elsewhere.
apiVersion: v1
kind: Namespace
metadata:
  name: cka-lab
  labels:
    kubernetes.io/metadata.name: cka-lab
    app.kubernetes.io/part-of: rootweaver-learning
    rootweaver.io/tier: learning
    pod-security.kubernetes.io/enforce: baseline
    pod-security.kubernetes.io/enforce-version: v1.35
    pod-security.kubernetes.io/audit: restricted
    pod-security.kubernetes.io/audit-version: v1.35
    pod-security.kubernetes.io/warn: restricted
    pod-security.kubernetes.io/warn-version: v1.35
  annotations:
    jira: VW-1492
    rootweaver.io/purpose: isolated-cka-practice
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 1–2 document the hard architectural boundary right at the top of the manifest: this namespace serves namespaced CKA exercises only, never destructive node, kubeadm, runtime, or storage drills.
2. Lines 3–10 declare `Namespace/cka-lab` with explicit `kubernetes.io/metadata.name`, `app.kubernetes.io/part-of: rootweaver-learning`, and `rootweaver.io/tier: learning` labels so policies and NetworkPolicy selectors can target it unambiguously.
3. Lines 11–12 enforce the `baseline` Pod Security Standard pinned to `v1.35`, blocking privileged escalation and `hostPath` mounts without requiring every teaching image to be rebuilt as rootless.
4. Lines 13–16 set `audit` and `warn` to `restricted` at `v1.35`, surfacing hardening warnings in API responses and audit logs without breaking ordinary learner workloads.
5. Lines 17–19 record the owning ticket annotation (`VW-1492`) and purpose metadata directly on the live namespace object.

</details>

## Zero quotas are stronger than polite instructions

Advice in a README does not stop a fat-fingered `kubectl expose --type=LoadBalancer` or a forgotten GPU request inside a test Deployment. Setting explicit zero ceilings in `ResourceQuota` turns those rules into synchronous API-server rejections.

Alongside the quota, `LimitRange/cka-lab-limits` supplies sane container defaults (`100m` CPU / `128Mi` memory / `128Mi` ephemeral-storage requested; `500m` CPU / `512Mi` memory / `256Mi` ephemeral-storage limit) and hard per-container maxima (`1` CPU, `1Gi` memory, `1Gi` ephemeral-storage). Because Kubernetes requires requests or limits on every container once a `ResourceQuota` tracks compute resources, pairing the two objects lets learners write quick minimal `kubectl run` pods without tripping missing-request errors, while guaranteeing no single container can swallow half the lab ceiling.

**Historical source excerpt.** `infrastructure/cka-lab/resource-quota.yaml` in `rootweaver-gitops` at `fda5d7d3` (MR `!386`), lines 1–25.

```yaml
apiVersion: v1
kind: ResourceQuota
metadata:
  name: cka-lab-quota
spec:
  hard:
    requests.cpu: "2"
    requests.memory: 2Gi
    limits.cpu: "4"
    limits.memory: 4Gi
    requests.ephemeral-storage: 4Gi
    limits.ephemeral-storage: 8Gi
    requests.nvidia.com/gpu: "0"
    pods: "20"
    persistentvolumeclaims: "0"
    services: "10"
    services.nodeports: "0"
    services.loadbalancers: "0"
    count/jobs.batch: "10"
    count/cronjobs.batch: "5"
    count/configmaps: "30"
    count/secrets: "30"
    count/serviceaccounts: "10"
    count/roles.rbac.authorization.k8s.io: "20"
    count/rolebindings.rbac.authorization.k8s.io: "20"
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 1–5 declare `ResourceQuota/cka-lab-quota` inside the namespace applied by `kustomization.yaml`.
2. Lines 6–12 cap aggregate compute requests (`2` CPU, `2Gi` memory, `4Gi` ephemeral storage) and hard limits (`4` CPU, `4Gi` memory, `8Gi` ephemeral storage), bounding noisy-neighbour risk on the shared K3s nodes.
3. Lines 13, 15, 17, and 18 set `requests.nvidia.com/gpu`, `persistentvolumeclaims`, `services.nodeports`, and `services.loadbalancers` to `"0"`. Any attempt to allocate cluster GPUs, persistent disks, node ports, or MetalLB/LoadBalancer addresses fails immediately at admission.
4. Lines 14, 16, and 19–25 cap object counts (`20` Pods, `10` Services, `10` Jobs, `5` CronJobs, `30` ConfigMaps, `30` Secrets, `10` ServiceAccounts, `20` Roles, and `20` RoleBindings) so a runaway loop cannot exhaust control-plane etcd object space.

</details>

Notice one subtle pairing between `rbac.yaml` and `resource-quota.yaml`: the student Role explicitly grants `persistentvolumeclaims` verbs inside `cka-lab`, yet `ResourceQuota` sets `persistentvolumeclaims: "0"`. That looks contradictory until you run a **synthetic illustrative example** of the admission pipeline: suppose a learner submits a 1 GiB PVC manifest referencing `local-path` while practicing volume syntax. RBAC answers *who may ask* (authorized in-namespace), and then the `ResourceQuota` admission controller evaluates the namespace total (`0 + 1 > 0`) and returns `403 Forbidden: exceeded quota: cka-lab-quota`. The learner sees the real Kubernetes admission boundary instead of an opaque missing-API error, while zero storage is ever allocated on disk.

| Resource / boundary | Limit or policy | Purpose in `cka-lab` |
| --- | --- | --- |
| Compute requests | `2` CPU · `2Gi` RAM · `4Gi` ephemeral | Keeps lab scheduling small on shared nodes |
| Compute limits | `4` CPU · `4Gi` RAM · `8Gi` ephemeral | Caps burst usage across up to `20` Pods |
| Per-container default / max | `100m`/`128Mi` req → `500m`/`512Mi` def · `1` CPU/`1Gi` max | Allows minimal `kubectl run` pods safely |
| Hard zero bans | `0` PVCs · `0` GPUs · `0` NodePort · `0` LoadBalancer | Prevents shared storage, GPU, and port collisions |
| Pod Security (`v1.35`) | `baseline` enforce · `restricted` audit/warn | Stops privileged/`hostPath` pods while teaching hardening |
| Object caps | `10` Services · `10` Jobs · `5` CronJobs · `30` ConfigMaps/Secrets | Contains accidental controller or manifest loops |

![Tight close-up of the protagonist's hands placing a small clear glass measuring cylinder onto a dry concrete sill while three oversized unused industrial pipe valves beside it remain firmly chained shut with blank matte padlocks.](/images/blog/s6e20/inline-01.png)

## Default-deny networking that keeps only CoreDNS open

Without network isolation, a pod running inside a training namespace can still reach internal databases such as PostgreSQL in `rw-data` or poke external endpoints over the internet. In Kubernetes, [NetworkPolicies](https://kubernetes.io/docs/concepts/services-networking/network-policies/) are additive: once any policy selects a pod for `Ingress` or `Egress`, only traffic explicitly matched by an allow rule is permitted.

Putting isolation in two separate resources makes the intent impossible to misread. `cka-lab-default-deny` selects every pod (`podSelector: {}`) and declares both `Ingress` and `Egress` with no allow rules. `cka-lab-same-namespace-and-dns` then opens exactly two paths: pod-to-pod traffic within `cka-lab`, and DNS lookups to `k8s-app: kube-dns` inside `kube-system` on TCP and UDP port `53`.

**Historical source excerpt.** `infrastructure/cka-lab/network-boundary.yaml` in `rootweaver-gitops` at `fda5d7d3` (MR `!386`), lines 1–40.

```yaml
# Shared-cluster boundary: lab Pods may communicate with each other and CoreDNS,
# but not with Rootweaver workloads or the public internet. Student RBAC is
# read-only for NetworkPolicies so exercises cannot remove this protection.
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: cka-lab-default-deny
spec:
  podSelector: {}
  policyTypes:
    - Ingress
    - Egress
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: cka-lab-same-namespace-and-dns
spec:
  podSelector: {}
  policyTypes:
    - Ingress
    - Egress
  ingress:
    - from:
        - podSelector: {}
  egress:
    - to:
        - podSelector: {}
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              k8s-app: kube-dns
      ports:
        - protocol: UDP
          port: 53
        - protocol: TCP
          port: 53
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 1–3 document why student RBAC keeps `NetworkPolicy` read-only: a learner who could delete these objects could erase the outer wall in one command.
2. Lines 4–12 create `cka-lab-default-deny`, matching all pods in `cka-lab` for both `Ingress` and `Egress` with empty allow lists so every packet is blocked by default.
3. Lines 14–22 declare `cka-lab-same-namespace-and-dns` across the same empty `podSelector` for both directions. Because policies union, this layers explicit holes on top of the deny baseline.
4. Lines 23–28 permit ingress and egress solely to peers selected by an empty `podSelector` within the same namespace (`cka-lab`), keeping ClusterIP service labs working locally.
5. Lines 29–40 add a single cross-namespace egress exception targeting pods labelled `k8s-app: kube-dns` in the namespace labelled `kubernetes.io/metadata.name: kube-system`, restricted strictly to `UDP` and `TCP` port `53`.

</details>

## Least-privilege RBAC and Kubernetes escalation prevention

A subtle trap in Kubernetes RBAC is granting `create`, `update`, and `patch` on `roles` and `rolebindings` inside a training namespace. A learner practicing RBAC missions legitimately needs to create Roles and RoleBindings. Without understanding how the API server guards privilege escalation, operators sometimes fear a student could write a `Role` granting access to `nodes` or wildcard `*`.

Kubernetes [RBAC escalation prevention](https://kubernetes.io/docs/reference/access-authn-authz/rbac/#privilege-escalation-prevention-and-bootstrapping) stops that directly: a principal can only create or modify a `Role` or `RoleBinding` whose permissions are a subset of permissions the principal already holds. Because `Role/cka-student` is purely namespaced, contains zero `*` wildcards, grants zero `ClusterRole` rights, and marks `networkpolicies` and `endpointslices` as read-only (`get`, `list`, `watch`), the student cannot mint broader rights even inside `cka-lab`.

**Historical source excerpt.** `infrastructure/cka-lab/rbac.yaml` in `rootweaver-gitops` at `fda5d7d3` (MR `!386`), lines 39–69.

```yaml
  - apiGroups: ["networking.k8s.io"]
    resources: ["networkpolicies"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["gateway.networking.k8s.io"]
    resources: ["gateways", "httproutes", "grpcroutes", "referencegrants"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["policy"]
    resources: ["poddisruptionbudgets"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["rbac.authorization.k8s.io"]
    resources: ["roles", "rolebindings"]
    verbs: ["get", "list", "watch", "create", "update", "patch", "delete"]
  - apiGroups: ["discovery.k8s.io"]
    resources: ["endpointslices"]
    verbs: ["get", "list", "watch"]
  - apiGroups: ["metrics.k8s.io"]
    resources: ["pods"]
    verbs: ["get", "list"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: cka-student
subjects:
  - kind: ServiceAccount
    name: cka-student
    namespace: cka-lab
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: cka-student
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 39–41 allow only `get`, `list`, and `watch` on `networkpolicies` inside `networking.k8s.io`. The student can inspect the firewall rules when diagnosing dropped packets, but cannot edit or delete them.
2. Lines 42–50 grant namespaced lifecycle verbs on Gateway API resources (`gateways`, `httproutes`, `grpcroutes`, `referencegrants`), `poddisruptionbudgets`, and `roles`/`rolebindings` for realistic CKA exercises.
3. Lines 51–56 keep `endpointslices` (`discovery.k8s.io`) read-only and pod metrics (`metrics.k8s.io`) readable with `get`/`list` so debugging missions can inspect routing and resource usage safely.
4. Lines 58–69 bind `ServiceAccount/cka-student` in namespace `cka-lab` strictly to `Role/cka-student` through a namespaced `RoleBinding`, never a `ClusterRoleBinding`.

</details>

## A blocking CI contract before Flux ever saw the manifests

![Wide symmetrical shot inside a brutalist concrete hydraulic gallery showing an enclosed shallow teal test chamber illuminated by a single shaft of overcast daylight while thick riveted floodgates wall off shadowed outer reservoirs.](/images/blog/s6e20/inline-02.png)

Before merging MR `!386`, Codex added a blocking GitLab CI job (`test-cka-lab-safety-contract`, `allow_failure: false`) that downloads pinned `kubectl` `v1.35.4` verified by SHA-256 (`b529430d...`), renders `kubectl kustomize infrastructure/cka-lab`, and executes `scripts/test_vw1492_cka_lab.py`. Any future MR that silently widens a quota, relaxes Pod Security from `baseline` to `privileged`, adds a wildcard to `cka-student`, or turns off Flux pruning breaks CI immediately.

**Historical source excerpt.** `scripts/test_vw1492_cka_lab.py` in `rootweaver-gitops` at `fda5d7d3` (MR `!386`), lines 36–61.

```python
def main() -> None:
    resources = render()
    assert {(item["kind"], item["metadata"]["name"]) for item in resources} == {
        ("Namespace", "cka-lab"),
        ("ResourceQuota", "cka-lab-quota"),
        ("LimitRange", "cka-lab-limits"),
        ("ServiceAccount", "cka-student"),
        ("Role", "cka-student"),
        ("RoleBinding", "cka-student"),
        ("NetworkPolicy", "cka-lab-default-deny"),
        ("NetworkPolicy", "cka-lab-same-namespace-and-dns"),
    }

    namespace = one(resources, "Namespace", "cka-lab")
    labels = namespace["metadata"]["labels"]
    assert labels["kubernetes.io/metadata.name"] == "cka-lab"
    assert labels["app.kubernetes.io/part-of"] == "rootweaver-learning"
    assert labels["rootweaver.io/tier"] == "learning"
    assert labels["pod-security.kubernetes.io/enforce"] == "baseline"
    assert labels["pod-security.kubernetes.io/enforce-version"] == "v1.35"
    assert labels["pod-security.kubernetes.io/audit"] == "restricted"
    assert labels["pod-security.kubernetes.io/audit-version"] == "v1.35"
    assert labels["pod-security.kubernetes.io/warn"] == "restricted"
    assert labels["pod-security.kubernetes.io/warn-version"] == "v1.35"
    assert namespace["metadata"]["annotations"]["jira"] == "VW-1492"

```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 36–47 render the full Kustomize output and assert the exact eight-object resource set (`Namespace`, `ResourceQuota`, `LimitRange`, `ServiceAccount`, `Role`, `RoleBinding`, and both `NetworkPolicy` objects), catching both accidental deletions and unexpected extra resources.
2. Lines 49–53 verify `Namespace/cka-lab` carries its exact metadata name and learning-tier ownership labels.
3. Lines 54–59 lock all six Pod Security Admission labels (`enforce: baseline`, `audit: restricted`, `warn: restricted`, each pinned to `v1.35`).
4. Lines 60–61 verify the `jira: VW-1492` annotation remains attached to the rendered Namespace object before subsequent blocks check the quota dictionary, exact RBAC rule list, zero wildcards, NetworkPolicies, Flux Kustomization, and `.gitlab-ci.yml` job definition.

</details>

## CI, Flux, and live allow-versus-deny acceptance

On 22 August, MR `!386` passed pipeline `2045` (all 15 jobs green) and protected-main pipeline `2046` (all 15 jobs green) on merge commit `fc6999e3`. Both `flux-system` and `cka-lab` reported `Ready` on `main@sha1:fc6999e32a116775147a93acdf2d7c7d810fd95b`. GitOps command lint scanned `628` YAML documents, and all eight rendered objects passed server-side dry-run.

Static checks never replace impersonating the actual student identity against the live API server. Under `cka-student` impersonation, the recorded acceptance run tested both sides of the boundary:

| Acceptance check | Expected outcome | Recorded live result |
| --- | --- | --- |
| Read cluster nodes or `rw-data` Pods | Denied | Refused |
| Delete `NetworkPolicy` or `ResourceQuota` | Denied | Refused |
| Request PVC, NodePort, LoadBalancer, GPU, or privileged `hostPath` | Denied | Rejected at admission |
| Create `Role` granting node access | Denied | Rejected by RBAC escalation prevention |
| Create Deployment, ClusterIP Service, and probe Pod in `cka-lab` | Allowed | Both Pods Ready on `rduffy-mini` |
| Reach `cka-peer.cka-lab.svc.cluster.local` from probe | Allowed | Resolved via CoreDNS, served NGINX page |
| Connect to `vault-postgres.rw-data.svc.cluster.local:5432` | Denied | Connection failed across namespace wall |

One small operator reality showed up during teardown: Codex attempted to remove the three temporary acceptance canaries (`deployment/cka-peer`, `service/cka-peer`, `pod/cka-probe`), and the local VW-463 — Wire missing hooks + add hook observability layer guard hook blocked the deletion. I deleted those three objects myself through my operator terminal. Fresh verification afterward confirmed zero Pods, Deployments, Services, Jobs, or CronJobs remained in `cka-lab`, `ResourceQuota` usage returned to zero, only the GitOps boundary and default namespace objects stayed behind, and `test_vw1492_cka_lab.py` passed again.

## What stayed unproved, practical lessons, and what comes next

The historical report keeps the limits of a shared-cluster practice namespace explicit:

- Destructive CKA domains — `kubeadm` upgrades, etcd backup and restore, node draining/breakage, CNI/CRI replacement, privileged workloads, `hostPath`, GPUs, and persistent-storage PVCs — are explicitly out of scope and require a disposable cluster.
- NetworkPolicy-authoring drills are intentionally constrained because `cka-student` is read-only on `NetworkPolicy` objects so learners cannot remove the outer production wall.
- Creating the lab proved the boundary holds for a probe canary; the first actual learner drill (Mission 0, a 12-minute unaided Service-path troubleshooting exercise) remained queued as follow-up work.

Three practical lessons stayed with me from this delivery:

1. **Test what a student can break, not only what they can deploy.** Positive `kubectl apply` proof shows the lab works; negative impersonation checks show the neighbouring cluster stays safe.
2. **Pair strict quotas with sane defaults.** Zero-quota rules block expensive or dangerous resources synchronously, while `LimitRange` defaults keep quick imperative practice frictionless.
3. **Keep GitOps ownership narrow.** Flux manages the eight permanent walls; learners keep full freedom over disposable exercise objects inside them.

I set the shared-cluster safety boundaries, CKA scope exclusions, and final canary cleanup inside my operator terminal, while Codex authored the GitOps manifests, blocking CI contract test, pipeline runs, and impersonation acceptance report.

Next, Episode 21 turns the same inventory-and-evidence discipline onto a very different problem: a MacBook Data volume hitting 97% utilization the very next day, why clearing a cache bought breathing room without panic-deleting Git worktrees, and how VW-988 — codex-handoff lane GC: auto-prune lane worktrees once their Jira is Done built a fail-closed cleanup controller.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>Pod Security Admission (PSA)</h3><p>Kubernetes built-in admission controller that enforces, audits, or warns on Pod Security Standards (privileged, baseline, restricted) via namespace labels.</p><a href="https://kubernetes.io/docs/concepts/security/pod-security-admission/">Kubernetes Pod Security Admission docs</a></section><section class="term"><h3>ResourceQuota</h3><p>Namespace-scoped constraint limiting aggregate compute requests, limits, and object counts — including hard zero bans for disallowed resources.</p><a href="https://kubernetes.io/docs/concepts/policy/resource-quotas/">Kubernetes Resource Quotas docs</a></section><section class="term"><h3>LimitRange</h3><p>Namespace policy injecting default CPU, memory, and ephemeral-storage requests/limits into containers and enforcing per-container bounds.</p><a href="https://kubernetes.io/docs/concepts/policy/limit-range/">Kubernetes Limit Ranges docs</a></section><section class="term"><h3>NetworkPolicy</h3><p>Additive pod-level firewall specification restricting ingress and egress traffic once selected; empty allow rules form a default-deny baseline.</p><a href="https://kubernetes.io/docs/concepts/services-networking/network-policies/">Kubernetes Network Policies docs</a></section><section class="term"><h3>RBAC escalation prevention</h3><p>Kubernetes API-server rule stopping principals from creating or editing Roles or RoleBindings that grant permissions they do not already possess.</p><a href="https://kubernetes.io/docs/reference/access-authn-authz/rbac/#privilege-escalation-prevention-and-bootstrapping">Kubernetes RBAC escalation docs</a></section></details>
