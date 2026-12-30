# keyring without the unused async backend

## Upstream and pin

This is the published `keyring` 3.6.3 crate by Walther Chen and Daniel Brotsky,
selected by the path patch in `src-tauri/Cargo.toml`. The original crate archive
SHA-256 is `eebcc3aff044e5944a8fbaf69eb277d11986064cba30c468730e8b9909fb551c`,
the checksum the application lockfile held before this patch. Its package VCS
receipt identifies commit `315cbdf6c6a9153d8c9f88b56568f29862d3e39d` of
<https://github.com/hwchen/keyring-rs>.

The upstream MIT and Apache-2.0 licenses are retained. The `src` directory is
byte for byte the published one. Examples, tests, the changelog and the package
lockfile are omitted.

## Patch

[`../keyring-manifest.patch`](../keyring-manifest.patch) is the complete delta,
and it touches only `Cargo.toml`. It removes the optional `secret-service` and
`zbus` dependencies and the features that enable them.

o8 uses the `sync-secret-service` backend, which talks to the Secret Service
through `dbus-secret-service`. The published `crypto-rust` feature also names
`secret-service?/crypto-rust`. Cargo writes that optional dependency to the
lockfile even though nothing builds it, so `cargo audit` reported zbus 4 and
zvariant 4, which have no patched release.

Do not drop `crypto-rust` to get the same result. Without it `keyring` opens a
plain Secret Service session and voice-provider keys cross D-Bus unencrypted.

## Verification

```sh
cargo tree --locked --target x86_64-unknown-linux-gnu -e features -i dbus-secret-service
cargo audit --file Cargo.lock --ignore RUSTSEC-2026-0195 --ignore RUSTSEC-2026-0194 --ignore RUSTSEC-2026-0235
```

The first must still show `dbus-secret-service feature "crypto-rust"`.

## Removal

Remove this copy when `secret_store.rs` moves to a keyring release without the
zbus 4 dependency, after checking on Linux that keys saved by this version are
still found.
