---
title: "A Replacement Credential Was Only Half the Proof"
description: "Why rotating an exposed Agent Control Plane database password is only half the proof, how MR !384 sealed v4 credentials in memory and verified old-login rejection, and how MR !385 pruned retired Secrets without breaking the active HMAC key."
pubDatetime: "2026-08-20"
shippingDatetime: 2026-12-28T14:05:00Z
author: Ryan Duffy
episode: 17
draft: false
image: /images/blog/s6e17/hero.png
imageAlt: "Inside a dim stone Edinburgh assay vault chamber, the protagonist stands before a heavy riveted steel-and-brass vault door holding a newly cast polished brass cylinder key while an older tarnished brass key rests face-down on a slate inspection block beside a snapped red wax seal."
series: "Season 6: Rootweaver"
---

*Engineering journal · 6–20 August 2026*

![Inside a dim stone Edinburgh assay vault chamber, the protagonist stands before a heavy riveted steel-and-brass vault door holding a newly cast polished brass cylinder key while an older tarnished brass key rests face-down on a slate inspection block beside a snapped red wax seal.](/images/blog/s6e17/hero.png)

In Episode 16, every unit and mutation test for governed terminal handoff passed with mocked providers, yet live host canaries stayed blocked behind a single security gate: VW-1474 — Agent Control Plane application credential re exposure. The incident started on 6 August with a read-only metadata diagnostic inside the running Agent Control Plane pod. That diagnostic passed a SQLAlchemy-style application connection string (`postgresql+psycopg://...`) straight to the lower-level `psycopg` driver. The driver rejected the dialect syntax before any SQL executed, and its parse error echoed the credential-bearing URI into a private Codex tool transcript.

A read-only query can still leak a secret through its failure surface. Even though no secret file was written, no external message was sent, and no cluster mutation occurred during the failed command, transcript privacy is not credential revocation. The exposed `agent_control_app` LOGIN-role password retained live authority until it was replaced and proved unusable.

Rotating the password and seeing a healthy replacement pod would only prove half the claim. I needed four separate proofs before admitting downstream host work under VW-1378 — Current Agent Control-Plane Refresh: fresh replacement credentials sealed without plaintext touching disk, atomic rotation of both database LOGIN roles, direct negative proof that the exposed v3 application password was rejected, and cleanup of retired Secret objects without breaking the active HMAC signing key.

<figure class="flow" id="s6e17-mechanism" aria-label="Mechanism diagram"><div class="flow-track"><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 11V8a5 5 0 0 1 10 0v3 M5 11h14v10H5z M12 15v2"/></svg>In-memory kubeseal</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7c0 1.7 3.6 3 8 3s8-1.3 8-3-3.6-3-8-3-8 1.3-8 3z M4 7v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7 M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5"/></svg>Atomic DB rotation</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3z M9 9l6 6 M15 9l-6 6"/></svg>Old-login rejection</div><svg class="flow-arrow" aria-hidden="true" viewBox="0 0 76 20"><path d="M2 10H72"/><path class="arrowhead" d="M66 5l6 5-6 5"/></svg><div class="flow-node"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12h14 M12 5v14 M5 5h5v5H5z M14 14h5v5h-5z"/></svg>Split mount &amp; prune</div></div><figcaption>Each stage guards a distinct boundary: sealing prevents plaintext leaks, the transaction swaps roles together, negative probing proves revocation, and split mounts preserve the active HMAC key.</figcaption><button type="button" class="motion-button" data-flow-motion aria-pressed="false" hidden>Pause motion</button></figure>

<script is:inline src="/images/blog/s6e17/flow-motion.js"></script>

## Why July's rotation did not cover August

This was not the first time the same credential class had leaked. On 27 July, during VW-1391 — Agent Control Plane Shadow Provider Integration Implementation Report, the incident recorded as VW-1404 — Agent Control Plane Application Credential Exposure hit two unsafe output paths in the same private subagent transcript. First, the same SQLAlchemy-to-`psycopg` format mismatch echoed an authenticated DSN. Second, a post-rotation metadata formatter printed encoded Kubernetes Secret data covering every runtime key, including the raw event-correlation HMAC key and the complete hash-only credential registry.

That July recovery rotated both database LOGIN roles to v3, installed a fresh v3 event-correlation HMAC epoch, issued v4 host bearers with a replacement hash-only registry, and pruned v1 and v2 Secrets. The incident closed cleanly. Yet a completed rotation only covers the values exposed up to that moment. When the diagnostic mistake recurred on 6 August, it exposed the live v3 application password that July had just minted. Prior containment gave us a disciplined recovery pattern, not immunity.

## In-memory sealing without plaintext on disk

Containment shipped on 20 August across two separate GitOps merge requests. The first, MR !384 (`b782c634efb6`, merged as `f149bb5d6f5d`), created the v4 rotation material without ever letting an unencrypted password touch disk, stdout, stderr, or a shell argument.

In `scripts/rotate_vw1474_agent_control_credentials.py` (inspected at `b782c634efb6`, lines 26–68), `sealed_secret()` builds a Kubernetes `Secret` manifest in memory with `"immutable": True`, serialises it with compact JSON separators, and pipes those bytes straight into [`kubeseal`](https://github.com/bitnami-labs/sealed-secrets) with `--scope strict`. Standard error is discarded to `subprocess.DEVNULL` so even a sealing error cannot echo input fields back into a terminal transcript. Once sealed, `write_mode_600()` creates a temporary sibling file using `os.O_CREAT | os.O_EXCL` with mode `0o600`, writes the encrypted YAML, and atomically swaps it into place with `os.replace()`.

**Historical source excerpt.** `scripts/rotate_vw1474_agent_control_credentials.py` at `b782c634efb6`, lines 26–68.

```python
def sealed_secret(name: str, namespace: str, data: dict[str, str]) -> bytes:
    manifest = json.dumps(
        {
            "apiVersion": "v1",
            "kind": "Secret",
            "metadata": {"name": name, "namespace": namespace},
            "type": "Opaque",
            "immutable": True,
            "stringData": data,
        },
        separators=(",", ":"),
    ).encode()
    result = subprocess.run(
        [
            "kubeseal",
            "--format",
            "yaml",
            "--scope",
            "strict",
            "--controller-name",
            CONTROLLER[0],
            "--controller-namespace",
            CONTROLLER[1],
        ],
        input=manifest,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    if result.returncode or b"apiVersion:" not in result.stdout:
        raise RuntimeError("sealing failed")
    return result.stdout


def write_mode_600(path: Path, content: bytes) -> None:
    temporary = path.with_suffix(path.suffix + ".tmp")
    try:
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as output:
            output.write(content)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Line 26 defines `sealed_secret`, taking a target Secret name, namespace, and plaintext key-value map and returning sealed YAML bytes.
2. Lines 27–37 build an immutable Kubernetes `Opaque` Secret JSON payload in memory using compact separators and encode it straight to UTF-8 bytes.
3. Lines 38–54 invoke `kubeseal --format yaml --scope strict` targeting the `sealed-secrets-controller` in `kube-system`, passing the plaintext JSON over stdin via `input=manifest`.
4. Setting `stderr=subprocess.DEVNULL` prevents any subprocess diagnostic from echoing manifest input, and `check=False` avoids Python attaching command context to an exception.
5. Lines 55–56 reject any non-zero exit code or output missing `apiVersion:` with a generic `RuntimeError("sealing failed")` that contains no secret material.
6. Line 57 returns only the encrypted SealedSecret YAML bytes.
7. Lines 60–61 define `write_mode_600` and compute a `.tmp` sibling path beside the final manifest path.
8. Line 63 creates the temporary file exclusively (`O_CREAT | O_EXCL`) with owner-only read/write permissions (`0o600`), refusing to overwrite any pre-existing temp file or symlink.
9. Lines 64–66 write the sealed YAML bytes and atomically replace the target path using `os.replace()`.
10. Lines 67–68 ensure any leftover `.tmp` file is removed whether the write succeeded or failed.

</details>

Below `sealed_secret()`, `main()` enforces idempotent refusal and all-or-nothing output. Using Python's [`secrets`](https://docs.python.org/3/library/secrets.html) module, it mints fresh 48-byte URL-safe tokens for both `agent_control_app` and `agent_control_migrator`, URL-encodes each password into its `postgresql+psycopg://` DSN using `quote(..., safe='')`, seals all three target manifests before writing any file, and deletes all targets if any exception fires.

**Historical source excerpt.** `scripts/rotate_vw1474_agent_control_credentials.py` at `b782c634efb6`, lines 71–116.

```python
def main() -> int:
    targets = {
        ROOT / "infrastructure/rw-data/agent-control-role-passwords-v4-sealedsecret.yaml",
        ROOT / "infrastructure/rw-agent-control/database-v4-sealedsecret.yaml",
        ROOT / "infrastructure/rw-agent-control-runtime/runtime-v4-sealedsecret.yaml",
    }
    if any(target.exists() for target in targets):
        print("agent_control_v4_rotation_material_refused")
        return 1
    app_password = secrets.token_urlsafe(48)
    migrator_password = secrets.token_urlsafe(48)
    app_dsn = (
        "postgresql+psycopg://agent_control_app:"
        f"{quote(app_password, safe='')}@{HOST}:5432/{DATABASE}"
    )
    migrator_dsn = (
        "postgresql+psycopg://agent_control_migrator:"
        f"{quote(migrator_password, safe='')}@{HOST}:5432/{DATABASE}"
    )
    try:
        outputs = {
            ROOT / "infrastructure/rw-data/agent-control-role-passwords-v4-sealedsecret.yaml": sealed_secret(
                "agent-control-role-passwords-v4",
                "rw-data",
                {"app-password": app_password, "migrator-password": migrator_password},
            ),
            ROOT / "infrastructure/rw-agent-control/database-v4-sealedsecret.yaml": sealed_secret(
                "agent-control-migrator-v4",
                "rw-agent-control",
                {"dsn": migrator_dsn},
            ),
            ROOT / "infrastructure/rw-agent-control-runtime/runtime-v4-sealedsecret.yaml": sealed_secret(
                "agent-control-runtime-v4",
                "rw-agent-control",
                {"dsn": app_dsn},
            ),
        }
        for target, sealed in outputs.items():
            write_mode_600(target, sealed)
    except Exception:
        for target in targets:
            target.unlink(missing_ok=True)
        print("agent_control_v4_rotation_material_failed")
        return 1
    print("agent_control_v4_rotation_material_sealed")
    return 0
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 72–76 list the three distinct SealedSecret destination paths spanning `rw-data`, `rw-agent-control`, and `rw-agent-control-runtime`.
2. Lines 77–79 refuse to run if any v4 manifest already exists, printing only the fixed receipt `agent_control_v4_rotation_material_refused` so an operator cannot accidentally clobber an active epoch.
3. Lines 80–81 generate cryptographically strong 48-byte URL-safe passwords in process memory for both the app and migrator roles.
4. Lines 82–89 assemble SQLAlchemy `postgresql+psycopg://` DSNs with `quote(..., safe='')` so punctuation in generated tokens can never corrupt URI parsing.
5. Lines 91–107 seal all three manifests in memory first into the `outputs` dictionary: role passwords for `rw-data`, migrator DSN for `rw-agent-control`, and app DSN for `rw-agent-control-runtime`.
6. Lines 108–109 write each sealed manifest only after all three `kubeseal` calls succeed.
7. Lines 110–114 roll back all three target files on any failure and print only the fixed failure token `agent_control_v4_rotation_material_failed` without dumping tracebacks.
8. Lines 115–116 print the fixed success receipt `agent_control_v4_rotation_material_sealed` and return exit code `0`.

</details>

Notice the subtle design detail in lines 82–89: the runtime keeps using `postgresql+psycopg://` DSNs because SQLAlchemy expects that dialect prefix. The root defect on 6 August was not the DSN format itself; it was feeding a SQLAlchemy DSN directly to raw `psycopg.connect()`. In the provisioner below, we avoid URI parsing altogether by passing `host`, `port`, `dbname`, `user`, and `password` as separate keyword arguments.

## The data-plane authority gate

Sealing three new files does not touch PostgreSQL. That job belongs strictly to `infrastructure/rw-data/agent-control-db-provisioner-job.yaml`, the data-plane authority gate introduced under VW-1390 — Agent Control Plane API, Identity and Local Client Daemon Implementation Report. It is the only workload permitted to mount `vault-postgres-secret`, and dependent schema migrations cannot reconcile until the provisioner finishes cleanly.

Inside one transaction guarded by `pg_advisory_xact_lock`, the provisioner enforces the four-role hierarchy using PostgreSQL [`ALTER ROLE`](https://www.postgresql.org/docs/current/sql-alterrole.html) rules: `agent_control_owner` (`NOLOGIN`), `agent_control_function_definer` (`NOLOGIN`), `agent_control_migrator` (`LOGIN NOINHERIT` with `SET ROLE TO agent_control_owner`), and `agent_control_app` (`LOGIN NOINHERIT`, DML-only). It resets existing attributes, strips unexpected memberships, sets both v4 passwords atomically, and checks schema ownership before committing.

Before committing to the final receipt, however, it has to test authentication without ever repeating the 6 August leak pattern. Lines 57–102 at `b782c634efb6` show `read_secret()`, `login_result()`, and the `mount-input-shape` stage. Every password is read from a read-only mounted file (zero environment variables), checked against empty strings, NUL bytes, and a 4,096-character bound, and probed via discrete keyword arguments so raw DSN formatting never occurs.

**Historical source excerpt.** `infrastructure/rw-data/agent-control-db-provisioner-job.yaml` at `b782c634efb6`, lines 57–102.

```python
def read_secret(path):
    return Path(path).read_text(encoding="utf-8").rstrip("\n")

def login_result(user, password):
    try:
        with psycopg.connect(
            host=HOST,
            port=5432,
            dbname=DATABASE,
            user=user,
            password=password,
            connect_timeout=5,
        ) as probe:
            with probe.cursor() as cursor:
                cursor.execute("SELECT session_user, current_user")
                return ("accepted", cursor.fetchone())
    except psycopg.OperationalError:
        return ("rejected_operational", None)
    except Exception:
        return ("other_error", None)

stage = "mount-input-shape"
try:
    new_migrator_password = read_secret(
        "/var/run/secrets/agent-control/v4/migrator-password"
    )
    new_app_password = read_secret(
        "/var/run/secrets/agent-control/v4/app-password"
    )
    old_app_password = read_secret(
        "/var/run/secrets/agent-control/v3/app-password"
    )
    admin_password = read_secret(
        "/var/run/secrets/vault-admin/password"
    )
    secret_inputs = (
        new_migrator_password,
        new_app_password,
        old_app_password,
        admin_password,
    )
    if any(
        not value or "\x00" in value or len(value) > 4096
        for value in secret_inputs
    ):
        raise RuntimeError("invalid secret input shape")
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 57–58 read each secret file as UTF-8 and strip only trailing newline characters so internal spaces or punctuation stay intact.
2. Lines 60–72 open a 5-second timeout `psycopg.connect` probe using discrete keyword arguments instead of a formatted DSN string, eliminating URI parse errors that could echo credentials.
3. Lines 70–72 run `SELECT session_user, current_user` and return `("accepted", (session_user, current_user))` so the caller verifies both login identity and effective role.
4. Lines 73–74 map `psycopg.OperationalError` (which covers authentication failures) to the bounded tuple `("rejected_operational", None)`, discarding the raw exception message.
5. Lines 75–76 catch any unexpected exception as `("other_error", None)` so no driver detail or password fragment escapes into logs.
6. Line 78 sets `stage = "mount-input-shape"` so any input failure emits a bounded stage name rather than a value.
7. Lines 80–91 load four read-only mounted secrets: the new v4 migrator password, new v4 app password, superseded v3 app password (mounted solely for negative testing), and vault admin password.
8. Lines 92–102 reject empty values, embedded NUL bytes, or strings longer than 4,096 characters before attempting any database connection.

</details>

![At a heavy riveted iron vault test door, the protagonist turns a tarnished old brass key in a newly re-pinned gleaming brass lock cylinder while a heavy iron bolt indicator stays firmly dropped in its blocked notch, with the bright new brass key resting flat on the ledge beside the lock plate.](/images/blog/s6e17/inline-01.png)

## Proving the old credential is dead

After the role transaction commits, the provisioner enters its verification stages. It does not assume `ALTER ROLE` worked simply because the SQL statement returned without raising. Lines 274–297 test both replacement logins for exact `(session_user, current_user)` tuples, and then deliberately attempt to authenticate with `old_app_password`.

**Historical source excerpt.** `infrastructure/rw-data/agent-control-db-provisioner-job.yaml` at `b782c634efb6`, lines 274–297.

```python
    stage = "new-role-check"
    if login_result(APP, new_app_password) != (
        "accepted",
        (APP, APP),
    ):
        raise RuntimeError("new app authentication failed")
    if login_result(MIGRATOR, new_migrator_password) != (
        "accepted",
        (MIGRATOR, OWNER),
    ):
        raise RuntimeError("new migrator authentication failed")

    stage = "superseded-role-check"
    if login_result(APP, old_app_password) != (
        "rejected_operational",
        None,
    ):
        raise RuntimeError("superseded app authentication was accepted")

    stage = "final"
    print("agent_control_db_rotation_v4_verified")
except Exception:
    print("agent_control_db_rotation_v4_failed:" + stage)
    raise SystemExit(1) from None
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Line 274 switches the failure label to `new-role-check`.
2. Lines 275–279 require `agent_control_app` to authenticate as both `session_user` and `current_user` equal to `agent_control_app`.
3. Lines 280–284 require `agent_control_migrator` to authenticate as `session_user = agent_control_migrator` with `current_user = agent_control_owner`, proving `SET ROLE TO` took effect.
4. Line 286 advances the failure label to `superseded-role-check`.
5. Lines 287–291 probe the database using `old_app_password` and require the exact result `("rejected_operational", None)`. If the old password is still accepted or hits a non-operational error, the Job fails.
6. Lines 293–294 emit the single fixed success receipt `agent_control_db_rotation_v4_verified`.
7. Lines 295–297 catch any exception, print only `agent_control_db_rotation_v4_failed:<stage>`, and exit via `raise SystemExit(1) from None` to suppress Python's chained traceback completely.

</details>

The table below shows a **synthetic illustrative trace** comparing a passing rotation run against a drift failure where the old password remained valid. No real password or database output appears in the table.

| Stage | Synthetic passing run | Synthetic drift failure |
| --- | --- | --- |
| `mount-input-shape` | All 4 files non-empty, no NUL byte, length <= 4,096 | Same |
| `transaction` | Advisory lock held; v4 passwords applied atomically | Transaction commits stale role mapping |
| `new-role-check` | App `(APP, APP)`; migrator `(MIGRATOR, OWNER)` | Passes |
| `superseded-role-check` | `old_app_password` returns `("rejected_operational", None)` | Returns `("accepted", (APP, APP))`; raises |
| Emitted stdout | `agent_control_db_rotation_v4_verified` | `agent_control_db_rotation_v4_failed:superseded-role-check` |

## The split-mount trap and cleanup slice

A naive cleanup after rotating to v4 would delete every `v3` Secret object in sight. That would have broken the runtime immediately. During the July incident, `agent-control-runtime-v3` held two distinct keys: `dsn` and `event-hmac-key`. Rotating database passwords did not rotate the event-correlation HMAC key, and deleting `agent-control-runtime-v3` would remove the live key used to correlate sanitized event identifiers.

In `infrastructure/rw-agent-control-runtime/deployment.yaml` (inspected at `b782c634efb6`, lines 98–125), the [projected volume](https://kubernetes.io/docs/concepts/storage/projected-volumes/) solves this cleanly by projecting only `dsn` from `agent-control-runtime-v4` and only `event-hmac-key` from `agent-control-runtime-v3`. The exposed v3 `dsn` stays sealed at rest and is never mounted into the container.

**Historical source excerpt.** `infrastructure/rw-agent-control-runtime/deployment.yaml` at `b782c634efb6`, lines 98–125. Note: bare ticket keys inside the YAML comment refer to VW-1393 — governed Codex hook outage exercise, VW-1468 — Memory consolidation and legacy promotion execution, and VW-1477 — Review Tracker Governed Apply Approval Loop — Execution Progress.

```yaml
      volumes:
        - name: runtime-secrets
          projected:
            defaultMode: 0440
            sources:
              - secret:
                  name: agent-control-runtime-v4
                  items:
                    - key: dsn
                      path: dsn
              - secret:
                  name: agent-control-runtime-v3
                  items:
                    - key: event-hmac-key
                      path: event-hmac-key
              - secret:
                  # VW-1393: v8 replaced the exposed Console-only credential
                  # hash; VW-1468: v10 adds service:legacy-promotion-runner;
                  # VW-1477: v11 adds service:review-tracker (prior versions
                  # stay applied as immutable receipts).
                  name: agent-control-credential-registry-v11
                  items:
                    - key: credential-registry.json
                      path: credential-registry.json
              - secret:
                  name: agent-control-envelope-keys-v1
                  items:
                    - key: envelope-keys.json
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 98–102 define a single `projected` volume named `runtime-secrets` with read-only group permissions `0440`.
2. Lines 103–107 project only the `dsn` key from the new `agent-control-runtime-v4` Secret into `/.../dsn`.
3. Lines 108–112 project only the `event-hmac-key` key from `agent-control-runtime-v3`, intentionally omitting the obsolete v3 `dsn`.
4. Lines 113–121 project the hash-only `credential-registry.json` from `agent-control-credential-registry-v11`, keeping earlier immutable registry receipts intact in GitOps.
5. Lines 122–125 project `envelope-keys.json` from `agent-control-envelope-keys-v1` alongside the runtime secrets.

</details>

Once MR !384 applied and `agent_control_db_rotation_v4_verified` proved the old v3 application credential rejected, cleanup MR !385 (`0cff205a52bf`, merged as `a5ea9c794049`) removed the obsolete v3 role-password and migrator SealedSecrets plus the temporary `old_app_password` mount and check. The compact table below records every Secret's steady-state disposition after MR !385.

| Secret object | Namespace | Mounted keys after MR !385 | Disposition |
| --- | --- | --- | --- |
| `agent-control-role-passwords-v4` | `rw-data` | `app-password`, `migrator-password` | Active provisioner source |
| `agent-control-migrator-v4` | `rw-agent-control` | `dsn` | Active schema migration source |
| `agent-control-runtime-v4` | `rw-agent-control` | `dsn` | Active runtime DSN source |
| `agent-control-runtime-v3` | `rw-agent-control` | `event-hmac-key` only (`dsn` unmounted) | Retained until HMAC key rotates independently |
| `agent-control-role-passwords-v3` | `rw-data` | None | Deleted in MR !385 |
| `agent-control-migrator-v3` | `rw-agent-control` | None | Deleted in MR !385 |

The manifest test suite in `scripts/test_vw1390_agent_control_runtime.py` (inspected at `0cff205a52bf`, lines 215–248 and 295–332) locked down that post-cleanup contract statically: verifying the retired v3 manifests are absent, only `vault-postgres-secret` and `agent-control-role-passwords-v4` are mounted on the provisioner, `old_app_password` is gone, and `login_result()` still collapses errors into bounded tuples when tested with synthetic exceptions.

**Historical source excerpt.** `scripts/test_vw1390_agent_control_runtime.py` at `0cff205a52bf`, lines 215–248.

```python
    assert "stringData" not in role_sealed["spec"]["template"]
    assert not (DATA / "agent-control-role-passwords-v3-sealedsecret.yaml").exists()

    provisioner = yaml.safe_load(
        (DATA / "agent-control-db-provisioner-job.yaml").read_text()
    )
    provisioner_pod = provisioner["spec"]["template"]["spec"]
    provisioner_container = provisioner_pod["containers"][0]
    provisioner_source = provisioner_container["command"][-1]
    ast.parse(provisioner_source)
    assert "env" not in provisioner_container
    mounted_secret_refs = {
        volume["secret"]["secretName"]
        for volume in provisioner_pod["volumes"]
        if "secret" in volume
    }
    assert mounted_secret_refs == {
        "vault-postgres-secret",
        ROLE_SECRET_NAME,
    }
    assert not (DATA / "agent-control-role-passwords-sealedsecret.yaml").exists()
    assert not (DATA / "agent-control-role-passwords-v2-sealedsecret.yaml").exists()
    assert all(
        mount["readOnly"] is True
        for mount in provisioner_container["volumeMounts"]
        if mount["name"] != "tmp"
    )
    allowed_failure_stages = {
        "mount-input-shape",
        "admin-connect",
        "transaction",
        "new-role-check",
        "final",
    }
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Line 215 ensures the v4 SealedSecret template contains no plaintext `stringData` block.
2. Line 216 asserts the retired v3 role-password manifest file has been deleted from `infrastructure/rw-data/`.
3. Lines 218–224 parse the provisioner Job manifest, extract its embedded Python script, and validate syntax via `ast.parse()`.
4. Line 225 forbids any environment-variable injection (`env`) on the provisioner container so credentials remain strictly file-mounted.
5. Lines 226–234 assert the provisioner mounts exactly two Secrets: `vault-postgres-secret` and `agent-control-role-passwords-v4`.
6. Lines 235–236 guard against regression by checking that retired v1 and v2 manifests remain absent.
7. Lines 237–241 require every non-`tmp` volume mount to be read-only.
8. Lines 242–248 freeze the allowed failure stage names after removing the one-time `superseded-role-check` stage.

</details>

**Historical source excerpt.** `scripts/test_vw1390_agent_control_runtime.py` at `0cff205a52bf`, lines 295–332.

```python
    provisioner_functions = {
        node.name: node
        for node in parsed_provisioner.body
        if isinstance(node, ast.FunctionDef)
    }
    assert "login_result" in provisioner_functions
    assert "old_app_password" not in provisioner_source
    assert "rejected_operational" in provisioner_source
    helper_module = ast.fix_missing_locations(
        ast.Module(
            body=[provisioner_functions["login_result"]],
            type_ignores=[],
        )
    )
    helper_namespace = {
        "HOST": "database.invalid",
        "DATABASE": "vault_index",
        "psycopg": fake_psycopg,
    }
    exec(compile(helper_module, "<provisioner-helpers>", "exec"), helper_namespace)

    def raise_operational(**_kwargs):
        raise fake_psycopg.OperationalError

    fake_psycopg.connect = raise_operational
    assert helper_namespace["login_result"]("role", "secret") == (
        "rejected_operational",
        None,
    )

    def raise_other(**_kwargs):
        raise ValueError

    fake_psycopg.connect = raise_other
    assert helper_namespace["login_result"]("role", "secret") == (
        "other_error",
        None,
    )
```

<details class="walkthrough"><summary>Explain this code line by line</summary>

1. Lines 295–302 inspect the parsed AST of the inline provisioner script, verifying `login_result` and `rejected_operational` remain present while `old_app_password` is gone.
2. Lines 303–314 compile only the extracted `login_result` function in an isolated namespace wired to a fake `psycopg` stub and dummy host `database.invalid`.
3. Lines 316–323 prove an `OperationalError` maps cleanly to `("rejected_operational", None)` without leaking exception text.
4. Lines 325–332 prove any unexpected `ValueError` collapses to `("other_error", None)` rather than escaping uncaught.

</details>

## Acceptance questions, verification, and honest boundaries

At closeout on 20 August, each verification check answered exactly one question. Putting them side by side keeps a green readiness probe from masquerading as proof of revocation.

| Acceptance question | What answered it on 20 August |
| --- | --- |
| Can the replacement logins authenticate? | Provisioner `new-role-check` verified `(APP, APP)` and `(MIGRATOR, OWNER)` |
| Is the exposed v3 app login unusable? | Provisioner `superseded-role-check` returned `("rejected_operational", None)` and printed `agent_control_db_rotation_v4_verified` |
| Did the application switch to v4? | [Flux](https://fluxcd.io/flux/concepts/) applied `f149bb5d` across all three Kustomizations; Deployment reached generation 22 (`1/1` Ready), `/healthz` and `/readyz` returned HTTP 200, and the v3 `dsn` was absent from the mount |
| Are retired Secret objects gone? | MR !385 (`a5ea9c79`) merged with green pipelines; v3 role-password and migrator Secrets absent; 16-line migration log and runtime log scan clean |

These deployment results are historical observations recorded in the 20 August incident report, not freshly rerun live probes. The code excerpts above were inspected directly from GitOps commits `b782c634efb6` and `0cff205a52bf`. Both runtime (`sha256:257b921b5b94a42b8874d708425533265864c00bc499e151fe0ad3a7ddeafe69`) and migration (`sha256:350a6c6cb4750dee7b8c338e24dc7bf63951af66a3b6fb315a5ae0bad7618bc7`) images remained pinned by immutable digest with all provider-capture and enforcement flags disabled.

Just as important is what this closeout does **not** claim:

1. **No exposure-duration claim.** Proving the v3 password failed on 20 August does not retroactively establish whether any copy existed outside the private transcript between 6 August and 20 August.
2. **Residual v3 Secret retained on purpose.** `agent-control-runtime-v3` stayed in place strictly for `event-hmac-key` until that key can be split or rotated independently.
3. **Separate incidents stayed separate.** Two other credential exposures recorded on 8 August did not borrow VW-1474's closure: VW-1485 — Grafana credential exposure (from a local MCP settings diagnostic) and VW-1487 — Legacy Matrix appservice credential exposure (plaintext registration credentials found in a tracked ConfigMap). Each carries its own containment evidence and rotation status.

Three practical lessons carried out of this rotation:

1. **Treat diagnostic failure paths as secret boundaries.** Passing a SQLAlchemy DSN directly to raw `psycopg` leaked a live password on a read-only command. Prefer discrete connection kwargs and bounded error categories wherever credentials are touched.
2. **Require negative proof before declaring containment.** A healthy replacement replica only proves new authority works. Always test the exact retired credential and require a bounded rejection result before pruning it.
3. **Split projected mounts before deleting legacy Secrets.** Deleting a multi-key Secret solely because one key rotated breaks every sibling consumer. Project only the active key until it rotates on its own schedule.

I directed the containment scope, split-mount boundaries, and operational admission gates, while Codex authored the bounded rotation script, GitOps merge requests, tests, and incident report.

Next, Episode 18 steps through the newly cleared gate onto live host canaries across protected-main and Linux systemd hosts, where transient heartbeats and dual-host contention replace mocked test suites.

<details class="glossary" data-glossary><summary>Glossary and primary references</summary><label hidden data-search>Find a term <input type="search" aria-label="Search glossary"> <button type="button" data-clear>Clear</button></label><p role="status"></p><section class="term"><h3>SealedSecret (strict scope)</h3><p>An encrypted Kubernetes resource produced by kubeseal bound to one exact Secret name and namespace so plaintext never lands in Git.</p><a href="https://github.com/bitnami-labs/sealed-secrets">Bitnami Sealed Secrets repository</a></section><section class="term"><h3>Projected volume</h3><p>A Kubernetes volume combining selected keys from multiple Secrets into one directory, allowing rotation of one key without remounting siblings.</p><a href="https://kubernetes.io/docs/concepts/storage/projected-volumes/">Kubernetes Projected Volumes documentation</a></section><section class="term"><h3>PostgreSQL NOINHERIT</h3><p>A role attribute preventing automatic privilege inheritance from granted roles until an explicit SET ROLE is executed.</p><a href="https://www.postgresql.org/docs/current/sql-alterrole.html">PostgreSQL ALTER ROLE reference</a></section><section class="term"><h3>Flux Kustomization</h3><p>A Flux controller resource declaring which Git repository path and revision reconcile into cluster state, with explicit dependency ordering.</p><a href="https://fluxcd.io/flux/concepts/">Flux concepts documentation</a></section><section class="term"><h3>Python secrets.token_urlsafe</h3><p>A cryptographically strong random text generator suited for tokens and passwords, producing URL-safe Base64 output.</p><a href="https://docs.python.org/3/library/secrets.html#secrets.token_urlsafe">Python secrets module reference</a></section></details>
