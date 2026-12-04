# MGU Store deployment

Fit Viewer supports three installation routes: the GitHub Releases channel through the dedicated `catalog` release; branch `main` through `mgu-repo.json`; and the existing self-contained USB ZIP. All remain experimental owner-operated installs. There is no automatic vehicle deployment.

## Catalog / Releases (recommended)

Add `jmwhelan/Fitviewer` in Store source settings and select Releases. Alternatively add the HTTPS catalog URL:

```
https://github.com/jmwhelan/Fitviewer/releases/download/catalog/catalog.json
```

`catalog.json` at the repository root and in the `catalog` release uses schema 2. It lists the app and helper with their real versions, sizes, SHA-256 values, ID7 compatibility and dependency requirements. Its artifact URLs are absolute public HTTPS links to the immutable `v0.4.9` assets; relative USB filenames would resolve in the wrong release. No GitHub token is required for this public source.

The dedicated catalog release is a discovery index, not a declaration that the app is stable. The actual versioned software release remains a prerelease. The pinned Store reader skips normal prereleases when scanning package releases, and tools need catalog metadata to retain their identity/dependencies reliably. No additional `mgu-store.json` is needed: the catalog provides titles and descriptions.

Do not change a versioned artifact's bytes after publication. Publish a new app/helper version, upload the matching assets first, verify their public URLs, then update the catalog last. The independent app/helper IDs, native tool manifest, units, uninstall declaration and minimum platform dependencies are already supplied. The deployment metadata adds no install hooks, privilege changes, OEM modifications, or vehicle-state changes.

## Branch source

Choose branch `main` for source builds. The root manifest explicitly lists only Fit Viewer and its helper, not retained RideTube applications. It declares:

- `tools/build_fitviewer_unit.py`, run by Store as an unprivileged Python 3.12 build with Node 8 on PATH and no network. It leaves exactly one app archive in `MGU_OUT`, without BMW's SDK.
- The specific shared source/build/license paths needed for partial repository downloads. `vendor/sax` contains the exact parser implementation/license from the hash-verified 0.4.9 package, allowing an offline build without npm.
- `deployment/fitviewer-local`, a flattened native tool kit with prebuilt target binaries, source helpers, unit files, sample and notices. The Store requires native tools prebuilt; it does not compile C/C++ on the MGU. Source remains in `native/fitviewer-local` and `native/ytdec`.
- `fitviewer-local` and `mgu-render` app dependencies. Store adds the `mgu-python` requirement for the Python build. The helper already declares `mgu-deploy` and `mgu-python`.

The build refuses renamed duplicate IDs because the helper authenticates the original app ID. Resolve source/origin conflicts manually; the builder does not remove or overwrite another app. `v0.4.9` predates the root repository manifest, so that existing Tags-channel snapshot is not a branch deployment source. Its source and package release remain valid for catalog/USB installation.

## Preparing a new version

Update both app and helper manifests, build/test the native targets if changed, and create the immutable USB package as documented in README.md. Then:

```sh
python3 tools/prepare_fitviewer_store.py
node tools/test_fitviewer_store.js
```

The preparation command verifies the original catalog's sizes/hashes before taking anything from the app/helper archives. It writes the HTTPS catalog, committed helper kit and pinned parser from those exact artifacts. Do not hand-edit generated helper copies; update the source, rebuild/repackage, and regenerate. Review/commit the generated files together with `mgu-repo.json`; update its minimum helper version when releasing a new one. Preserve corresponding-source availability and third-party notices. The FFmpeg source archive is already attached to the software release.

The prebuilt helper and runtime JS are unchanged from the verified 0.4.9 USB release. No build products from unrelated projects or proprietary BMW SDK are included. Source-only changes after publishing a version can be tested through branch revisions; do not silently replace a versioned release package.

## Validation (host / isolated Linux only)

Requires the pinned sibling MGU Store checkout and the original local USB package for comparison:

```sh
node tools/test_fitviewer_store.js

docker build --platform linux/amd64 -f tools/store-build-test.Dockerfile -t fitviewer-store-build-test .
docker run --rm --platform linux/amd64 --network none --memory 200m \
  -v "$PWD:/source:ro" fitviewer-store-build-test \
  python3 /source/tools/test_fitviewer_store_build.py
```

The first test uses the actual pinned Store repo/catalog parsers, packing routine and installer validator, without running installation. The second copies only declared build inputs into a disposable directory, rejects an aliased ID, builds on Node 8.16.2/Python 3.12 as uid 10001 with no network under a 200 MB memory limit, and checks the one output archive, parser license and SDK exclusion. No vehicle functions or root helpers are invoked.

After publishing, verify public discovery and downloads using the Store reader with a host curl transport:

```sh
node tools/test_fitviewer_store.js --remote
```

Expected final output: `Live public GitHub Releases source discovered both components; both downloads matched catalog hashes`. This tests listing/download integrity, not an actual MGU installation, donor SDK extraction or playback.
