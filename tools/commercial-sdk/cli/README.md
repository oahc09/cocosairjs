# CocosAirJS Commercial CLI (internal T01 candidate)

Separate offline npm tooling; it is not a default engine dependency or commercial-release approval. This initial CLI is deliberately pinned to the verified R12 SDK artifact. Node 22+, npm, the local R12 consumer tarball, a WebGL2 browser; Windows cross-staging additionally requires the exact official Electron 45.8.2 win32-x64 ZIP and unzip. No engine checkout is required.

In an empty directory with the two local tarballs:

```sh
npm install --offline --ignore-scripts --no-audit --no-fund ./cocosair-commercial-cli-1.0.0.tgz
./node_modules/.bin/air-commercial init my-game ./CocosAirJS-SDK-R12-1.0.0-Consumer.tgz
cd my-game
npm install --offline --ignore-scripts --no-audit --no-fund
npm test
cd ..
./node_modules/.bin/air-commercial doctor my-game
./node_modules/.bin/air-commercial build my-game web-build
./node_modules/.bin/air-commercial serve web-build 4180
```

Open http://127.0.0.1:4180/ in a WebGL2 browser. Right arrow or Right button collects crystals; left backtracks; three crystals complete the trail. Reload or reopen at the same origin to restore progress. Restart explicitly clears progress. Use the equivalent .cmd executable on Windows. The generated project contains the actual local SDK archive to preserve offline install reproducibility. The output has an immutable resource manifest, fixed SDK provenance, and SDK notices. Missing prerequisites and hash mismatches fail nonzero, and output creation is atomic for single-writer use.

Optional static Windows packaging (Linux with unzip):

```sh
./node_modules/.bin/air-commercial windows web-build ./electron-v45.8.2-win32-x64.zip win-build
```

Launch CrystalTrail.exe on an approved Windows x64 test machine. Cross-staging is not proof of Windows execution, hardware acceleration, commercial SDK license closure or Steam acceptance. The app has a sandboxed renderer, manifest-only custom protocol and no Node bridge. LocalStorage is an illustrative same-origin save, not the production save-slot durability adapter. No rights clearance to distribute this internal test artifact.
