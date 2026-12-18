---
title: "An Encrypted Room Needs an Encrypted Sender"
description: "Why TLS alone leaves unencrypted Matrix rooms readable on the homeserver — and how Synapse invite-room defaults plus a PostgreSQL-backed fail-closed E2EE notifier closed both halves."
pubDatetime: "2026-08-09"
shippingDatetime: 2026-12-18T08:30:00Z
author: Ryan Duffy
episode: 13
draft: false
image: /images/blog/s6e13/hero.png
imageAlt: "On a sunlit stone-and-glass alpine station terrace overlooking a turquoise glacial valley and snow-dusted peaks, the protagonist inspects a brass-and-quartz cipher cylinder."
series: "Season 6: Rootweaver"
---

*Engineering journal · 7–9 August 2026*

![On a sunlit stone-and-glass alpine station terrace overlooking a turquoise glacial valley and snow-dusted peaks, the protagonist inspects a brass-and-quartz cipher cylinder.](/images/blog/s6e13/hero.png)


In Episode 12, the consolidation pipeline wired up a bounded notification to tell me when proposals were waiting in the inbox. That raised a sharper question about the rooms receiving those alerts: who can actually read a Matrix message once it reaches the homeserver? TLS protects traffic in transit over HTTPS, yet an unencrypted room still leaves every message readable to the server and its service integrations.

On 7 August 2026, an authorized [Matrix Client-Server API](https://spec.matrix.org/latest/client-server-api/) check across `65` rooms joined by the supplied account found zero `m.room.encryption` state events. Fixing that required two separate pieces of engineering across 7–9 August: setting a safe room-creation default under VW-1478 — Matrix private-room E2EE default, and designing a dedicated fail-closed sender under VW-1482 — Encrypted Rootweaver automation notifier.

For the room-level encryption specification that governs key exchange and Megolm events in Matrix, see [Matrix end-to-end encryption](https://spec.matrix.org/latest/client-server-api/#end-to-end-encryption).

## Why room defaults alone are not enough

The first fix targeted Synapse configuration in GitOps commit <code class="tok-commit">8da5cc10072f</code>. Setting `encryption_enabled_by_default_for_room_type: invite` tells Synapse to enable encryption automatically whenever a new local private or invite-only room is created. Choosing `invite` instead of `all` was deliberate: existing bridge and bot rooms still depended on their plaintext integration contract, so leaving them outside the default preserved compatibility while making the boundary explicit.

```yaml
    # VW-1478: Encrypt newly created private/invite rooms by default. Existing
    # rooms are unchanged; operational bridge and bot rooms stay unencrypted
    # unless explicitly created as private human-only rooms.
    encryption_enabled_by_default_for_room_type: invite
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Comment documents the scope boundary in GitOps: only newly created private or invite-only rooms inherit encryption automatically.</li><li>Setting <code class="tok-env">encryption_enabled_by_default_for_room_type: invite</code> leaves pre-existing rooms and operational bridge rooms unchanged so existing integrations do not silently break.</li></ol></details>

Because Synapse renders its final `homeserver.yaml` inside an init container, changing a ConfigMap key is inert unless the pod actually reloads. GitOps commit <code class="tok-commit">ad790f2f059c</code> added `reloader.stakater.com/auto: "true"` to `infrastructure/matrix/02-synapse-deployment.yaml`. The 7 August implementation report records Flux `Kustomization/matrix` ready, Synapse Deployment observed at generation `29` with replacement pod `synapse-8448ccbd4c-cmj46` healthy, `/rendered/homeserver.yaml` carrying the `invite` setting, and the public versions endpoint returning HTTP `200` over verified TLS.

Yet encrypting the room only solves half the problem. Once a private room like `Rootweaver Automations` requires `m.room.encrypted`, the legacy application-service bot cannot speak there — it never initialises Matrix client encryption and must never emit plaintext into an encrypted room.

<figure class="flow s6e13-flow"><figcaption>Fail-closed E2EE notifier path: durable Olm/Megolm startup before Kafka consumption</figcaption><div class="flow-track"><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h5"/></svg><b>Olm &amp; PgCrypto</b><small>Verify Megolm room + share keys</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16 M4 12h16 M4 19h16 M8 3v4 M15 10v4 M11 17v4"/></svg><b>Bounded event</b><small>radar.review-ready only</small></span><svg class="flow-arrow" viewBox="0 0 84 20" aria-hidden="true"><path d="M3 10 H76" /><path class="arrowhead" d="M69 4 L76 10 L69 16" /></svg><span class="flow-node"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg><b>Encrypted send</b><small>m.room.encrypted; no plaintext</small></span></div><button class="motion-button" type="button" data-flow-motion hidden>Pause motion</button></figure>

## Failing closed when crypto state is missing

Under `VW-1482`, the notifier was designed as a separate `rootweaver-e2ee-notifier` service using a normal non-admin Matrix account, a dedicated pre-provisioned `device_id`, and durable PostgreSQL-backed crypto stores (`PgCryptoStore` and `PgCryptoStateStore`) rather than an ephemeral file or PVC. In commit <code class="tok-commit">e9a38162d4b3</code>, `rootweaver-matrix-bot/e2ee_notifier.py` enforces two layers of verification before and during every send: first checking room encryption and membership at startup, and then re-checking `crypto_enabled` and `MEGOLM_V1` on every individual notification.

```python
async def _verified_room_members(client: Any, config: E2EENotifierConfig) -> list[Any]:
    """Fetch current state and refuse a room that is not the configured Megolm room."""

    mautrix = _mautrix_types()
    try:
        encryption = await client.get_state_event(
            config.room_id, mautrix.EventType.ROOM_ENCRYPTION
        )
    except Exception as exc:
        raise RuntimeError("Matrix room encryption could not be verified") from exc
    if encryption.algorithm != mautrix.EncryptionAlgorithm.MEGOLM_V1:
        raise RuntimeError("Matrix room does not use required Megolm encryption")
    try:
        members = await client.get_joined_members(config.room_id)
    except Exception as exc:
        raise RuntimeError("Matrix room membership could not be verified") from exc
    if config.user_id not in members:
        raise RuntimeError("configured Matrix room is unavailable")
    return list(members)
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Query the room's <code class="tok-env">ROOM_ENCRYPTION</code> state event and raise immediately if the homeserver lookup fails, preventing unverified startup.</li><li>Verify the algorithm is strictly <code class="tok-env">MEGOLM_V1</code> so a misconfigured or unencrypted room is rejected before keys are shared.</li><li>Confirm the notifier's own <code class="tok-env">config.user_id</code> is in the joined member list before returning recipients for Megolm group-session sharing.</li></ol></details>

Even after startup succeeds, `EncryptedNotifier.send` refuses to rely on cached assumptions. On every message, it confirms `self._client.crypto_enabled`, fetches the room's encryption state again, checks `MEGOLM_V1`, and calls `send_message_event(..., disable_encryption=False)` so plaintext fallback is structurally impossible inside the sender.

```python
    async def send(self, notification: RadarNotification) -> str:
        if not self._client.crypto_enabled:
            raise RuntimeError("Matrix crypto is not initialised")
        mautrix = _mautrix_types()
        try:
            encryption = await self._client.get_state_event(
                self._room_id, mautrix.EventType.ROOM_ENCRYPTION
            )
        except Exception as exc:
            raise RuntimeError("Matrix room encryption could not be verified") from exc
        if encryption.algorithm != mautrix.EncryptionAlgorithm.MEGOLM_V1:
            raise RuntimeError("Matrix room does not use required Megolm encryption")
        return await self._client.send_message_event(
            self._room_id,
            mautrix.EventType.ROOM_MESSAGE,
            mautrix.TextMessageEventContent(
                msgtype=mautrix.MessageType.NOTICE,
                body=notification.render(),
            ),
            disable_encryption=False,
        )
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Fail immediately if <code class="tok-env">crypto_enabled</code> is false on the client instance.</li><li>Re-verify the target room's <code class="tok-env">ROOM_ENCRYPTION</code> state event and <code class="tok-env">MEGOLM_V1</code> algorithm before transmitting every notice.</li><li>Send a <code class="tok-env">NOTICE</code> message with <code class="tok-env">disable_encryption=False</code> so Mautrix encrypts the event into <code class="tok-env">m.room.encrypted</code> instead of ever falling back to plaintext.</li></ol></details>

![Dramatic low-angle view beneath a red-and-cream mountain cableway pylon against a deep blue sky as the protagonist checks a weatherproof steel signal-junction box mounted on a granite boulder.](/images/blog/s6e13/inline-01.png)

## Give the sender a narrower job than the room owner

Least privilege shaped the Matrix permissions just as much as the cryptography. Inside `Rootweaver Automations`, the dedicated notifier account holds power level `1`, which permits only `m.room.message` and `m.room.encrypted`. It cannot invite users, kick members, alter room state, manage the parent `Rootweaver` Space, or promote itself. Ryan remains the sole room and Space administrator. Meanwhile, the Kafka consumer reads only the bounded `radar.review-ready` event (`batch_id`, `summary`, and an `https://` `review_url`) — carrying no bearer tokens, no corpus text, and no chat-side approval commands.

Startup ordering matters here too. In `initialise_e2ee_client`, the service starts its PostgreSQL crypto database, upgrades schemas, loads the `OlmMachine`, verifies the room, shares the Megolm group session with joined members, and initializes `DurableDeliveryStore` *before* it returns a client ready to poll Kafka. If any step throws, `_cleanup_initialisation` closes the client and stops the database cleanly.

Separating the notifier's persistence from Synapse's own database also mattered operationally. Under `VW-1482`, `Mautrix` 0.21's `PgCryptoStore` and `PgCryptoStateStore` received a dedicated PostgreSQL database and restricted owner role on `matrix-postgres`, reachable only by `rootweaver-e2ee-notifier` and PostgreSQL itself — never sharing Synapse's database and never relying on a single-pod SQLite file on a PVC. Credentials, the pre-provisioned `device_id`, room destination, and database DSN were all bound as namespace-scoped `SealedSecret` manifests. Once a notification succeeds, `DurableDeliveryStore` records `batch_id` in `e2ee_notifier_delivery` with `ON CONFLICT DO NOTHING` before the Kafka offset is committed, ensuring at-least-once Kafka restarts do not spam duplicate alerts into `Rootweaver Automations`.

```python
        machine = machine_factory(client, crypto_store, state_store)
        client.crypto = machine
        await machine.load()
        if not client.crypto_enabled:
            raise RuntimeError("Matrix crypto is not initialised")
        members = await _verified_room_members(client, config)
        await machine.share_group_session(config.room_id, members)
        deliveries = DurableDeliveryStore(database)
        await deliveries.ensure_schema()
        return PersistentE2EEClient(
            client=client, database=database, deliveries=deliveries
        )
    except BaseException:
        await _cleanup_initialisation(client, database)
        raise
```

<details class="walkthrough"><summary>Explain this code line by line</summary><ol><li>Attach the <code class="tok-env">OlmMachine</code> to the Matrix client, load persisted keys from PostgreSQL, and assert <code class="tok-env">client.crypto_enabled</code>.</li><li>Verify room encryption and membership via <code class="tok-env">_verified_room_members</code>, then proactively call <code class="tok-env">share_group_session</code> before accepting any Kafka traffic.</li><li>Ensure the <code class="tok-env">e2ee_notifier_delivery</code> deduplication table exists, and clean up all partial connections if any startup step raises.</li></ol></details>

To make the separation between room policy, sender readiness, and legacy bridge contracts concrete, consider a synthetic routing scenario across two rooms:

| Target room (synthetic example) | Room &amp; sender state | Safe outcome |
| --- | --- | --- |
| New private invite room (`Rootweaver Automations`) | `MEGOLM_V1` active; `PgCryptoStore` loaded &amp; keys shared | Notifier emits `m.room.encrypted`; Element decrypts on phone |
| New private invite room after pod restart | HTTP reachable, `OlmMachine` not yet loaded | Startup fails closed before Kafka poll; zero plaintext leak |
| Pre-existing bridge room | No `m.room.encryption` event; plaintext bridge contract | Notifier refuses target (`not Megolm`); legacy room untouched |

## Honest boundaries of the 7–9 August record

Separating what is established from what remains an acceptance gate keeps the engineering record clean:

- **Established by `VW-1478` (7 August):** Synapse generation `29` rendered `encryption_enabled_by_default_for_room_type: invite` and served verified TLS responses, leaving existing rooms and bridge contracts untouched.
- **Established by `VW-1482` (8–9 August):** A private E2EE room existed inside the `Rootweaver` Space with the non-admin notifier at power level `1`, and `e2ee_notifier.py` implemented PostgreSQL-backed Olm/Megolm startup, fail-closed room checks, and `DurableDeliveryStore` deduplication.
- **Still an acceptance gate in that window:** A deployed Linux-container canary delivering an actual `m.room.encrypted` event readable in Element on Ryan's phone remained a separate live verification step rather than being inferred from unit tests or room creation alone.

The practical lesson is straightforward: verify room policy and sender cryptography independently. A green pod liveness probe does not prove its crypto store is caught up, and an encrypted room only stays encrypted if every sender inside it refuses to fall back to plaintext.

Next, attention turns back to the plaintext bridge itself — rotating the shared credential pair between Synapse and the WhatsApp bridge, where two rollout failures stopped the change before the bridge could reconnect.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>End-to-end encryption</h3><p>A system where participating clients encrypt and decrypt message content, with the homeserver relaying ciphertext.</p><a href="https://spec.matrix.org/latest/client-server-api/#end-to-end-encryption">Matrix E2EE specification</a></section><section class="term"><h3>Megolm</h3><p>Matrix's group-session cryptographic protocol used to encrypt room messages efficiently for verified room members.</p></section><section class="term"><h3>Fail-closed notifier</h3><p>A notification service that aborts startup or send operations when encryption state or keys cannot be verified, rather than falling back to plaintext.</p></section></details>
<script is:inline src="/images/blog/s6e13/flow-motion.js"></script>
