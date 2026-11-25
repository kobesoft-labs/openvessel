# Changelog

OpenVessel follows [Semantic Versioning](https://semver.org). Each release states the Node.js
version it ports; see [docs/NODE-VERSION.md](docs/NODE-VERSION.md) for how that version is tracked.

## Unreleased · Node.js v26.13.1

Follows the Node.js 26 LTS patch release (a security release) and finds CommonJS named exports the way
Node 26 does.

### Results

- Node's own test suite: 1529 of the 1530 tests a browser can pass (Chrome 156); the one left passes on
  its own and times out in a full run (`deepStrictEqual` on 8 MB typed arrays is slow in JavaScript).
- Astro corpus: 131 of 147 real sites build (127 on 2.0.1). The four Tailwind CSS 4 sites without a
  lockfile build again with Tailwind CSS 4.3.5, which fixed the WebAssembly build that hung in 4.3.4.

### Node.js runtime

- The ported runtime follows Node.js v26.13.1 (Active LTS "Lithium"): its `lib/` (https Agent keys for
  TLS options, proxy URLs with credentials redacted in errors, `zlib` `params()` after `destroy()`, TLS
  server callbacks after destroy) and `process.versions` (llhttp 9.4.4, undici 8.12.4, brotli 1.2.1,
  sqlite 3.54.1). See [docs/node-upgrades/26.13.0-to-26.13.1.md](docs/node-upgrades/26.13.0-to-26.13.1.md).
- `http_parser`: an `execute()` from inside a parser callback (JavaScript that feeds the parser again)
  restores the caller's buffer, and a span left in another buffer is refused with
  `HPE_REENTRANT_EXECUTE`, as in Node 26.13.1. The parser's state is only written back when `execute()`
  returns, as in llparse, so a nested call starts where the outer one did.
- llhttp 9.4.4: with `httpValidation: 'relaxed'` (`kLenientHeaderValueRelaxed`), a relaxed byte goes
  back to the ordinary header-value scanner and anything else is `Invalid header value char`.
- CommonJS named exports for `import` (`internalBinding('cjs_lexer')`, and the kernel's ES module
  facades): a port of merve 1.2.2, the lexer Node 26 uses, replaces cjs-module-lexer (no longer a
  dependency). On 28,718 CommonJS files from npm it finds the same names, in the same order, as Node
  26.13.1. TypeScript's re-export getters (`get: function () { return __importDefault(x).default; }`) no
  longer hide a name, so `import { useIsomorphicLayoutEffect } from 'react-use'` works, and
  `module.exports = { a: require('./a') }` re-exports `./a`.
- Worker threads: a message a worker posts just before it ends is delivered before `'exit'` (it could be
  lost when the thread was reported gone first), and the ES modules of different worker threads of a
  process no longer share URLs (a worker could run another worker's module).
- `fs.cpSync` and `fs.cp` with `force: false` and `preserveTimestamps: true` leave the times of the files
  they skip alone.
- The brotli WebAssembly module is built from upstream brotli 1.2.1, which includes the decoder change
  Node used to patch in (the module is byte-identical).

### Tests and tools

- `test/fixtures-gen/cjs_lexer.mjs` records merve's results from real Node for the cjs_lexer unit test;
  the http_parser fixtures cover nested `execute()` calls and relaxed header values.
- `src/nodejs/bindings/zlib/wasm/build.mjs` takes `ONLY=brotli` or `ONLY=zstd`.

## 2.0.1 — 2026-11-03 · Node.js v26.13.0

Hardening from a security review. All three are inside the virtual machine (between programs running in
the same tab); the host page, the origin isolation and the network policy are unaffected.

- `open()` and `writeFile` with `O_CREAT|O_EXCL` (`fs` flag `wx`) fail with `EEXIST` on a dangling
  symbolic link, as on Linux. They used to create the file the link points to.
- `mkdtemp`, `mktemp` and the kernel files that carry large `MessageChannel` messages get their names
  from the browser's cryptographic random number generator instead of `Math.random`, so other programs
  can't predict them.
- Those message files are created exclusively, and a reader only reads and removes files of that kind.

## 2.0.0 — 2026-11-03 · Node.js v26.13.0

Major version: OpenVessel now ports a new Node.js major. The host API and the embedding requirements
are unchanged, but programs run on Node.js 26 instead of 22.

### Upgrading

- Programs see Node.js 26's behaviour, including what Node 23–26 removed or changed: the `_stream_*`
  modules and `assert.CallTracker` are gone, `--experimental-strip-types` and
  `--experimental-require-module` are now `--strip-types` and `--require-module` (the old names are
  aliases), and `localStorage`/`sessionStorage` exist as globals. Check packages that pin
  `engines.node` to 22.
- Embedders don't need to change anything; the bundled Node `lib/` (`dist/runtime/nodelib.js`) grows
  from about 4.5 MB to about 6.6 MB.

### Results

- Node's own test suite: 1516 of 1516 tests that a browser can pass (Chrome 156); 1484 in Firefox 157.
- Astro corpus: 127 of 147 real sites build. Four more (Tailwind CSS 4 sites without a lockfile)
  currently get `tailwindcss` 4.3.4, whose WebAssembly build hangs while loading in real Node.js 26 as
  well; with 4.3.3 they build, which gives 131, as on 1.2.1.

### Node.js runtime

- The ported runtime follows Node.js v26.13.0 (Active LTS "Lithium") instead of v22.23.4: Node's own
  `lib/` from 26.13.0, `process.version` `v26.13.0`, and the bindings Node 24–26 added or changed
  (see [docs/node-upgrades/22.23.4-to-26.13.0.md](docs/node-upgrades/22.23.4-to-26.13.0.md) and
  [docs/NODE-VERSION.md](docs/NODE-VERSION.md)).
- Node's own test suite: 1516 of 1516 (100%) of the tests a browser can pass across the targeted modules,
  now including WebCrypto; the 47 exclusions are listed with the reason in
  [docs/compatibility.md](docs/compatibility.md). Every test that passed on the v22.23.4 port and is still
  in Node's suite passes.
- AsyncLocalStorage: Node 24+ defaults to `--async-context-frame`, which needs V8's
  continuation-preserved embedder data; a browser doesn't expose it, so OpenVessel defaults to
  `--no-async-context-frame` and AsyncLocalStorage runs on async_hooks as before.
- New in Node 26 and available: `localStorage` (`--localstorage-file`, kept as a JSON file) and
  `sessionStorage`, `URLPattern` (the browser's), `navigator.locks` (per thread), `import source` /
  `import defer` (defer is eager), `--prof-process`, worker CPU and heap profiles (empty profiles),
  `Buffer` `indexOf` with an end, `util.parseEnv` with a null prototype, `process.execve` errors that
  can be caught.
- crypto: ML-KEM, ML-DSA and SLH-DSA (through `@noble/post-quantum`, a new dependency), KEM
  encapsulation, Argon2, KMAC, TurboSHAKE, KangarooTwelve, ChaCha20-Poly1305 and AES-OCB in WebCrypto,
  AES-SIV, AES-GCM-SIV, SM4, XTS, `crypto.parsePKCS12`, multi-prime RSA.
- Pending `WebAssembly.compile`/`instantiate` keep the process alive, as in Node (a top-level `await`
  of them ended the process early; Astro 5/6 builds failed with "Unexpected early exit").
  `WebAssembly.compileStreaming`/`instantiateStreaming` stay available.
- `MessageChannel` messages larger than the shared ring used for `receiveMessageOnPort` are passed
  through the kernel, so a module loader hook (`module.register`, used by Tailwind 4) can return a large
  module source (a 12 MB generated module hung the build).
- Environment variables Node reads as options (`NODE_REDIRECT_WARNINGS`, `NODE_PENDING_DEPRECATION`,
  `NODE_PRESERVE_SYMLINKS`, …) apply.
- File-backed blobs (`fs.openAsBlob`) fail to read once the file has changed; `/proc/sys/kernel/hostname`
  exists and `mkdir` under `/proc` fails with `ENOENT`; `/bin/pwd` rejects invalid options as GNU's does.

### Tests and tools

- The end-to-end harness falls back to Playwright's Chromium when Google Chrome isn't installed
  (`OV_CHROME`). `corpus/run.mjs` takes `--shard=i/n` and `OV_CORPUS_MINUTES`, and a hung browser no
  longer stalls a run. `corpus/collect.mjs` works with GNU tar. `net-gate.mjs` uses httpbin.dev for
  redirects to other hosts (httpbin.org stopped allowing them).

## 1.2.1 — 2026-10-26 · Node.js v22.23.4

- The preview relay accepts a host on the same origin again when the host page is outside the preview's
  scope, as in one-origin deployments (GitHub Pages). 1.2.0 refused every same-origin parent, so
  `createPreview()` failed there with `OpenVessel: preview relay did not start`. A preview page that frames
  the relay is still refused.

## 1.2.0 — 2026-10-26 · Node.js v22.23.4

### Node.js runtime

- The ported runtime (Node.js's own `lib/` on `internalBinding()` in TypeScript) is now the default for
  every `node` process. Writing `legacy` to `/etc/openvessel/node` selects the older hand-written runtime;
  `port` is still accepted and means the default. All published compatibility numbers were already measured
  on the ported runtime.
- Command line: V8 flags are checked against V8's list and passed on as Node does; option names accept `_`
  for `-`; `--no-` on a non-boolean option is an invalid negation; `--env-file`, `--env-file-if-exists`,
  `--run`, `--watch`, `--prof-process`, `--v8-options` and `--stack-trace-limit` behave as in Node. A
  worker's `execArgv` takes no V8 flags.
- Native resources (handles, requests, fs, zlib, dns) are AsyncWraps, so `async_hooks` sees `init`,
  `before`/`after` and `destroy` for them.
- `fetch` to a virtual port uses the scheme's default port and goes through `tls` for `https:`, with
  undici's headers, redirects and decoding; `fetch` returns the global `Response` class.
- `Response#clone()`, `Request#clone()`, `Response.json()`, `Response.error()` and `Response.redirect()`
  return instances of the global classes, so `instanceof Response` holds for them as in Node (an Astro
  endpoint that returned a cloned `Response` failed with `EndpointDidNotReturnAResponse`).
- An HTTPS server inside the runtime no longer hangs (a server's TLSWrap takes over the socket's reads).
- `import.meta.dirname` and `import.meta.filename` for `file:` modules; `os.release()`/`os.version()` in
  `uname` order; llhttp reports 9.4.3, as `process.versions` says.
- A handler attached with `then()`/`catch()` drops a held rejection at once, as V8's promise reject
  callback does.
- WASI: path calls stay inside their directory fd (`ENOTCAPABLE`, as uvwasi), including `..` above the
  directory a module sees as `/`.
- `NAPI_RS_FORCE_WASI=true` is in the default environment, the value both older and newer napi-rs loaders
  read as forcing WASI.
- Legacy runtime: its URLs (`/__ov/esm`, `/__ov/builtin`, `/__ov/net`) live under the runtime's base, so it
  works when served under a path; `process.dlopen` fails with `ERR_DLOPEN_FAILED` and `process.umask` uses
  the kernel's mask; `node:wasi` takes `version` and skips undefined env values.

### Firefox

- The ported runtime runs in the current Firefox release: the shell, npm, Astro build and dev server with
  the preview, and 1200 of the 1237 Node tests that pass in Chrome. Chrome results are unchanged.
- V8's stack trace API (CallSites, `Error.prepareStackTrace`, V8-format stacks) is emulated where the engine
  lacks it, and SpiderMonkey's messages for ESM syntax errors, early function close, top-level `return` and
  the promise brand check are recognised.
- Without `location.ancestorOrigins`, the runtime refuses a parent that isn't the top-level window.

### Host API

- `Process.end()` works on terminal processes: it sends EOF (`^D`) through the line discipline.
- New `error` event (`RuntimeErrorEvent`) for errors the runtime frame reports after boot. A reloaded
  runtime frame or a kernel that stops answering is fatal: waiting and later calls reject and processes end.
- `permission-settled` carries `decision`, which is `'timeout'` when nobody answered; it is also emitted on
  timeout, and the built-in dialog closes then.
- `server-ready` is held until the preview relay is up, so its `url` works at once; a failed relay start is
  retried by the next `previewUrl()` or `createPreview()`.
- Host method arguments are checked (`ERR_INVALID_ARG_TYPE`, `ERR_INVALID_ARG_VALUE`) and every error reaches
  the host with a code.
- `runtimeUrl` and `previewUrl` whose last segment has no extension are treated as directories.
- `teardown()` rejects waiting calls, ends processes, removes its message listeners and closes its dialogs;
  a failed boot removes its frame.

### Network policy and previews

- Loopback hosts (`localhost`, `*.localhost`, `127.0.0.0/8`, `::1`, …) are always denied by the policy, in
  every mode. `curl`, `wget` and the package managers send loopback URLs to the virtual ports instead, and a
  preview page's `http://localhost:<port>` reaches that virtual port.
- Presets are checked as own properties; IPv6 hosts and patterns are supported.
- Several runtime frames on one origin share one service worker: each kernel runs under its own
  `/__ov/k/<id>/` prefix, and module loads and network checks go to the kernel the URL names.
- Redirects are checked at the URL where they end, in the runtime and in the preview.
- The preview fails closed without a kernel channel, and asks the policy before a page opens a WebSocket to
  an outside host.
- In the preview, `no-cors` loads (images, classic scripts) pass through and are checked at their first URL
  only, so images from servers without CORS show. The preview service worker is served with COEP
  `credentialless`; `scripts/serve.mjs` no longer sends `Service-Worker-Allowed`.
- `'once'` allows only the waiting requests and is never cached; `setPolicy()` and `clearSession()` make the
  preview service workers drop cached allows.
- The kernel names the initiator of a permission request from the process table, so a process can't pose
  as npm. An unanswered request gives a timeout error (504).

### Shell and commands

- `cmd &` runs in a new process, so `$!` works with `kill` and `wait`; EXIT, ERR and signal traps run; bash
  error and alias semantics; `"$@"` with no parameters expands to nothing; `[[ =~ ]]` takes unquoted
  parentheses and blanks as bash does.
- GNU option parsing and fixes across coreutils (`timeout`, `xargs`, `kill`, `seq`, `chmod`, `tr`, `find`,
  `date`, `grep`, `sed`, `tail`, `diff`, `stat`, …).
- `curl -i`/`-I`/`-D` show the origin server's status line and headers, not the proxy's; more short-option
  combinations and `-w`, `-G`, `-A`, `-e`, `-u`.

### Package managers

- Options are read where the real clients read them (`-h` and unknown flags pass on to scripts and `npx`
  commands); `npx -p`; dist-tags are saved as `^version`; full metadata for `view`; `npm root -g`, `help`,
  workspace selection and per-client command precedence.
- Yarn Berry lockfiles give version hints, workspace links are recorded like npm, and a failed compat index
  fetch is retried.

### Kernel

- Linux signal table and `kill` semantics (process groups, signal 0), a per-process `umask`, permission
  checks for processes, `EMFILE` from `RLIMIT_NOFILE`, and ephemeral ports for the connecting side of TCP.
- A process's worker threads use the runtime its main thread started with.
- `/dev/tty` is a character device node.

### Tooling and docs

- Technical reference in English and Japanese (`docs/reference/`).
- `OV_BROWSER=firefox` runs the end-to-end harness in Playwright's Firefox.
- `corpus/run.mjs` runs on the ported runtime by default (results in `corpus/results/port/`) and takes
  `--legacy`; `test/e2e/dev.mjs` takes `--legacy`; `test/node-compat/run.mjs` warns about tests missing from
  the baseline.

## 1.1.1 — 2026-10-26 · Node.js v22.23.4

- Fix: `npm install` could pick a `@napi-rs/wasm-runtime` whose emnapi peer doesn't match the emnapi a
  WebAssembly binding pins (wasm-runtime 1.2.6 with rolldown's binding: rolldown, and so Astro 7, failed to
  load). The installer now takes the newest release in the binding's range whose peer accepts that emnapi.

## 1.1.0 — 2026-10-25 · Node.js v22.23.4

- The class returned by `spawn()` is now `Process` (was `VesselProcess`). Only the entry point keeps the
  product name; every type reachable from it has a neutral name. `VesselProcess` stays as a deprecated alias.

## 1.0.0 — 2026-10-25 · Node.js v22.23.4

First stable release.

- Runs Node.js v22.23.4's own `lib/` in a browser tab; the C++ half (`internalBinding()`) is
  re-implemented in TypeScript on a small kernel (file system, processes, pipes, TTY, sockets, `sh`).
- `npm`, `pnpm`, `yarn` and `bun` clients, installing real projects from the npm registry.
- Astro 7, 6 and 5: `install`, `build` and `dev` with hot module replacement, previewed in an iframe.
  131 of a corpus of 147 real sites build.
- Node's own test suite: 1237 of the 1237 tests a browser can pass (34 more are listed with the reason).
- Native packages are installed as their WebAssembly builds; compat packages cover Pagefind,
  resvg-js and cn-font-split.
- Outgoing network traffic is checked against one network policy (`ask`, `allowlist`, `allow-all`); servers use
  virtual ports and are never reachable from outside.
- Host API (`OpenVessel.boot`, `mount`, `export`, `spawn`, `exec`, `ps`, `ports`, `on`,
  `createPreview`, `previewUrl`, `teardown`) with TypeScript declarations.

### Stability

From 1.0.0 the host API (`dist/host`, with its declarations) and the three-origin embedding
requirements are covered by semver. Not covered: `src/` internals, the files inside `dist/runtime`
and `dist/preview`, and the contents of the compat packages.
