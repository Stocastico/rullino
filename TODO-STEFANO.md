# TODO Stefano

Things only the maintainer can do before going public. Delete the file when it is empty (it is a working list, not documentation). Written 4 Nov 2026; the plan behind it is "Before going public" in [PLAN.md](./PLAN.md).

## Domani, sulla tua macchina (2 Dec 2026)

Tutto in `main` (PR #244 e #246 unite): non c'è più nulla da fare con il branch di Claude. In ordine, quello che richiede il tuo computer:

1. [ ] `git pull` su `main`, poi `pnpm install && pnpm typecheck && pnpm test:all` (un controllo che la tua macchina vede lo stesso verde della CI; su Windows lo script di test usa Chrome installato).
2. [x] ~~Placeholder npm di `@rullino/codecs`~~ (fatto il 3 dic, Trusted Publisher compreso; resta solo `@rullino/editor` se decidi di pubblicarlo) — **Placeholder npm di `@rullino/codecs`** (obbligatorio prima della 0.9): in una cartella vuota crea `package.json` con `{ "name": "@rullino/codecs", "version": "0.0.0", "description": "placeholder" }`, poi `npm publish --access public`; su npmjs.com → pacchetto → Settings → Trusted Publisher → GitHub Actions: utente `Stocastico`, repo `rullino`, workflow `release.yml`, nessun environment; infine `npm deprecate @rullino/codecs@0.0.0 "placeholder"`. (Per `@rullino/editor`, solo se decidi di pubblicarlo: stessi passi con quel nome.)
3. [ ] **Release 0.9.0** — pronta: la PR "Release 0.9.0" ha le versioni a 0.9.0 e la sezione `## [0.9.0]` del CHANGELOG, `pnpm test:pack` passa. Dopo il merge, dal tuo computer: `git checkout main && git pull && git tag v0.9.0 origin/main && git push origin v0.9.0`. Il workflow `release.yml` pubblica codecs per primo e editor per ultimo (se un pacchetto fallisce, un re-run pubblica solo quelli mancanti). Poi, in una cartella pulita: `npm init -y && npm i @rullino/web` e `npx rullino validate --help`; controlla che i 9 pacchetti mostrino 0.9.0 su npm e che i README si vedano.
4. [x] **Wiki** (fatto 3 dic): crea la prima pagina dal sito (Wiki → Create the first page), poi `node scripts/publish-wiki.mjs --dry-run` e `node scripts/publish-wiki.mjs`.
5. [ ] **Licenza CC BY 4.0 della specifica**: scarica https://creativecommons.org/licenses/by/4.0/legalcode.txt e salvalo come `spec/LICENSE-CC-BY-4.0.txt` (commit + PR; il testo legale non va scritto a memoria).
6a. [x] ~~Rilancia il report sull'RTX con `wide`~~ (fatto il 3 dic, 1087 casi: le tolleranze hardware di kuwahara, canny, adaptiveThreshold e bilateral sono fissate dai tuoi numeri; il timeout di `browser-vs-node` era solo carico). **Da fare quando puoi: `pnpm test:browser` sull'RTX dopo il pull, per vedere se ora passa tutto** (restano da guardare solo cose che il report non misura).
6. [ ] **Hardware check** (nessuna installazione, solo browser; già fatti: M1 Chrome/Safari, iPhone, Android, RTX 40 Chrome e Firefox, Mac Intel 2016 con Firefox): apri https://stefanomasneri.com/rullino/check/ su Firefox (M1), sul Mac Intel vecchio (Safari e Chrome) e su un portatile Windows con GPU Intel o AMD; premi i tre pulsanti, copia il report, incollalo su #209 con nome della macchina e versione di macOS/Windows.
7. [ ] **Calibrazione Lightroom** (#198): con Lightroom, esporta 2-3 tuoi preset `.xmp` e per ciascuno un JPEG sRGB della stessa foto; poi `npx rullino import preset.xmp -o /tmp/p` e `npx rullino render --edit /tmp/p/preset.json foto.jpg -o /tmp/out`; manda a Claude preset + JPEG di Lightroom + il nostro output per far tarare le scale.
8. [ ] **File Ultra HDR vero** da un telefono Android (Pixel/Samsung con Ultra HDR attivo): allegalo a #182. Poi `npx rullino info foto.jpg` per vedere cosa legge.
9. [ ] **Pulizia GitHub** (dal browser, 10 minuti): cancella il branch `claude/api-audit` (rimasto da un errore, il proxy di Claude non può cancellarlo); chiudi #202, #203, #96 (e #100 se resta quieto); fissa #165. (Discussions abilitate e milestone create, 3 dic.)
10. [ ] **Leggi** `STABILITY.md` (bozza della politica 1.0, #200) e `docs/design/api-audit.md`: accetta, cambia o scarta; decidi se pubblicare `@rullino/editor`.

Il resto di questo file (sotto) è l'elenco completo; questo blocco è la parte che serve la tua macchina.

## Start here (updated 1 Dec 2026)

You fell a bit behind, so this is the short list in the order that matters. Details are in the sections below. Everything Claude could do without you is in the branch `claude/relaxed-rubin-vy6qzn` (see "What is new" at the end of this block).

1. [x] ~~Merge the work of the branch~~ (done 1–2 Dec: PR #244 and #246; the rest of this item is history): `claude/relaxed-rubin-vy6qzn` into `main` (Claude did not open a PR: ask for one, or open it yourself; the repository's rule is one PR per issue, but this branch holds several small ones: `.3dl`, `.acv`, Lightroom import, CLI `import` / `lut`, the tools page, `spec/`, the fast paths, docs. Splitting it is possible if you prefer).
2. **Before the 0.9 release, the npm placeholder for `@rullino/codecs`** (section 0, the unticked box). Without it `@rullino/web` and `@rullino/node` cannot be installed, and the release workflow stops at the first package. 15 minutes on your machine.
3. **Release 0.9.0** (when 1 is done and CI is green): `node scripts/set-version.mjs 0.9.0`, a `## [0.9.0]` section in CHANGELOG.md (Claude can write it: ask), merge, `git tag v0.9.0 origin/main && git push origin v0.9.0`. 0.9 holds codecs, metadata, colour management, HDR, short links, `rullino validate / import / lut`, the Lightroom import and the new tools page. Then do the npm checks of section 3 and 4 on the published packages.
4. **GitHub settings** (sections 0 and 2): Discussions, milestones, label colours, pin #165, repository description / topics / social image. About 30 minutes, and they are what a visitor sees first.
5. **Real-hardware checks** (section 1): Firefox on the M1, the old Intel Mac, a Windows laptop. Open the check page, copy the report, paste it on a new issue (#209 is the open one).
6. **Calibrate the Lightroom import** (new, #198): the mapping is approximate and never compared with Lightroom. If you have Lightroom (or a friend does): export two or three of *your* presets (`.xmp`), render one photo with each in Lightroom (JPEG, sRGB), send me the preset and the JPEG, and Claude compares them with `rullino import` + `render` and tunes the scales (contrast, whites, blacks, HSL, vignette) where they are far off. Without Lightroom renders the scales stay guesses; the report says so.
7. **The CC BY 4.0 text for the specification** (new, #204): `spec/LICENSE` points to the licence but does not contain its legal text; copy the plain text from https://creativecommons.org/licenses/by/4.0/legalcode.txt into `spec/LICENSE-CC-BY-4.0.txt` (Claude did not paste it from memory: a legal text must be exact).
8. **An Ultra HDR file from a real Android phone** (Pixel or Samsung, camera app with "Ultra HDR" on): put one JPEG in a comment on #182 or send it to Claude. The reader was written from the specification and libultrahdr's source and has never seen a file from a real phone; this is the test that matters.
9. **A tolerance for the playground main chunk**: it is at 98% of 101 KB. Nothing to do now; the next feature there will need either a lazy chunk (like the Code dialog) or a decision to raise the limit again.
10. **Read [STABILITY.md](./STABILITY.md)** (new, a draft written by Claude for #200): semver from 1.0, v3 documents read forever, one minor version of deprecation, supported browsers and Node versions. It is your policy to accept, change or reject; nothing in it binds before 1.0.
11. [x] ~~Decide whether `@rullino/editor` is published~~ (3 Dec: yes, with 0.9.0, Trusted Publisher set; Claude added it to the release lists, last in the publish order. **The registry did not have `@rullino/editor` yet when checked (404): if npmjs.com only lets you set a Trusted Publisher on an existing package, publish the 0.0.0 placeholder as for codecs; if the release fails on it, the other packages are already out and a re-run publishes only the editor.**) Original note: **Decide whether `@rullino/editor` is published** (new, #195): the first slice is in `packages/editor` (an element, a model, tests; README says what is missing). To publish it: add it to the release lists (Claude can: `set-version.mjs`, `release-info.mjs`, `pack-smoke.mjs`, `release.yml`), and do the npm placeholder + Trusted Publisher for `@rullino/editor` as for codecs. Until then it is in the repository only.
12. Launch things (Filerobot issue, screen capture, launch post, 3–5 teams to write to): section 5. Not before 0.9 is on npm.

**What is new since 24 Nov (done by Claude, nothing to do but review)**: `.3dl` LUT reader (#202) and Photoshop `.acv` curves reader (#203), both with their first-issue tests; Lightroom / Camera Raw preset import with an approximation report (#198), the CLI commands `rullino import` and `rullino lut`, and a tools page *Lightroom preset to look and LUT*; the playground opens `.3dl` files; the conformance suite and `spec/` (#204, started); fast CPU paths for five more filters (#127); the edit document reference now documents version 3; a guide for presets, curves and LUTs; CHANGELOG, CLAUDE.md, README, wiki. Open and **not** done because it needs a decision or hardware: #209 (hardware), #237 (launch), #196 / #195 / #200 (design and API audit: Claude can start the audit when you say so), RAW (#183 and after: waits for the adoption gate, three outside developers).

**Issues you can close** (Claude could not, it only comments when asked): #202 and #203 once the branch is merged (#201 is already closed), #96 (the playground without WebGPU works and is tested). #100 (Dawn stall) has not shown again since the shared instance (#223): close it if a few weeks pass quiet.

## 0. Road to 1.0 (added 15 Nov 2026) — in this order

Claude wrote the proposal ([docs/design/road-to-1.0.md](./docs/design/road-to-1.0.md), revised the same day after a market check: the library is the headline, the web part is "rullino tools", job pages on top of it, not another editor), the umbrella issue [#165](https://github.com/Stocastico/rullino/issues/165), the epics (#166, #167, #206, #168, #170, #171, #173, and #207 for what moved after 1.0; #169 and #172 closed as deferred), the work items with RFCs (#174, #181, #196; #187 deferred), three good first issues (#201–#203), the RFC issue form and the wiki pages (`docs/wiki/`). What only you can do:

1. [x] ~~Upload the M1 reports~~ (Chrome and Safari, 15 Nov): every filter within the real-GPU tolerances, no change needed. Firefox on the M1 is still missing (section 1).
2. [x] ~~Answer the open questions~~ (15 Nov: metadata kept by default with a strip option, Cloudflare Worker yes, MIT for code + CC BY 4.0 for the spec text, the adoption gate before RAW).
   - [x] ~~Short links (#208): Cloudflare account, KV namespace, `CLOUDFLARE_API_TOKEN` secret~~ (24 Nov; the free `workers.dev` address, no subdomain).
   - [x] ~~Deploy the short-link Worker~~ (24 Nov: live at `https://rullino-links.stocastico.workers.dev`; the playground's Share button makes `#l=` links). Run the workflow again only after a change to `apps/short-links`.
   - [x] ~~Before the next release (0.9): the npm placeholder for `@rullino/codecs`~~ (done 3 Dec: published as 0.0.0, deprecated "placeholder", Trusted Publisher set; checked in the registry). Original note: **the npm placeholder for `@rullino/codecs`** (new package, #179). On your machine: a folder with only `{ "name": "@rullino/codecs", "version": "0.0.0", "description": "placeholder" }` as package.json, `npm publish --access public`; then on npmjs.com, the package's Settings → Trusted Publisher → GitHub Actions: user `Stocastico`, repository `rullino`, workflow `release.yml`, no environment; then `npm deprecate @rullino/codecs@0.0.0 "placeholder"`. Since #180 `@rullino/web` and `@rullino/node` **depend** on it, so without it they cannot be installed: the release workflow publishes `@rullino/codecs` first and stops if it fails (a re-run after the fix publishes only what is missing).
3. [x] ~~Merge the PR #205~~ (merged).
4. [~] **Discussions** enabled (3 Dec) with the default categories (Announcements, General, Ideas, Polls, Q&A, Show and tell). Left for you: add an *RFCs* category (open format) if you want one thread per RFC, and post the first threads (welcome + how to ask; #174, #181, #196: Claude cannot create discussions, only draft the text). Original note: **Enable Discussions** (Settings > General > Features > Discussions), with the categories *Announcements*, *Q&A*, *Ideas*, *RFCs* (open format), *Show and tell*. Then ask Claude to write the first posts (welcome + how to ask; one thread per RFC pointing at its issue). Claude cannot enable it, and the tools it has cannot post discussions until it exists.
5. [x] ~~Initialise the wiki~~ (published 3 Dec). Original note: **Initialise the wiki**: Wiki tab > "Create the first page" > save anything. Then from your machine: `node scripts/publish-wiki.mjs --dry-run`, then `node scripts/publish-wiki.mjs`. (Claude cannot push to `rullino.wiki.git`.)
6. [x] ~~Milestones~~ (created by Claude 3 Dec: v0.8 … v1.0 and post-1.0, every open roadmap issue assigned by its label). Original note: **Milestones** (Issues > Milestones > New; Claude's tools cannot create them): `0.8`, `0.9`, `0.10`, `0.11`, `0.12`, `0.13`, `1.0`. Then ask Claude to put each issue in its milestone (it can set a milestone once it exists). The labels `v0.8` … `v1.0` already do the same job, so this is optional.
7. [ ] **Label colours and descriptions** (Issues > Labels): the new labels came out grey. Suggested: `roadmap-1.0` #5319e7 "Part of the road to 1.0 (#165)"; `rfc` #fbca04 "Design proposal, argued before code"; `v0.8` … `v1.0` one colour (#c5def5) "Planned for this release"; `post-1.0` #d4c5f9 "Deferred until after 1.0"; `epic` #3e4b9e. `v0.14` is no longer used: delete it.
8. [ ] **Pin** #165 (issue page > "Pin issue") so visitors see the roadmap first.
9. [ ] **A Project board** (optional; Projects > New > Roadmap layout, add the `roadmap-1.0` issues, group by label). Claude cannot create Projects.
10. [ ] **Old epics**: #66 (distribution) and #67 (launch) are on hold by your choice; close them as "not planned" with a link to #165, or leave them open. Say which and Claude does it.
11. [x] ~~Release 0.7.0~~: out since 12 Nov, and it already contains the CLI, the playground's CPU fallback and the benchmarks page (an earlier note here said otherwise). 0.8.0 comes when its epic (#166) is done.
12. [x] ~~Read the v3 RFC and answer its questions~~ (20 Nov: any order with cycle check, `mix` and `resize` in 0.8, `serializeChain` writes v3, names as proposed).

## 1. Test on real hardware (the "within the published tolerance" claim)

The tolerances are verified on software GPUs and one RTX 40 (Windows, Chrome). Needed: one run per machine/browser below. **Nothing to install**: open **https://stefanomasneri.com/rullino/check/** (live after the PR with the page is merged and the Pages deploy has run), press the three buttons in order (device is described on load; "Run the parity check", about a minute; "Run the speed check"), then **Copy the report** (or **Download as a file** if copying fails) and paste it as a comment on a new issue "Parity on real GPUs", with the machine's name and macOS version. Claude then decides per filter, as for the RTX.

- [x] ~~**Mac M1**: Chrome, Safari~~ (15 Nov, within the real-GPU tolerances).
- [ ] **Mac M1, Firefox** (needs a recent version for WebGPU; if the page says WebGPU is not available, that is the result: run the speed check anyway).
- [~] **Mac Intel (2016), Firefox 159** (reported 2 Dec): no WebGPU, so the CPU backend; 2 logical cores, so one thread (the pool starts from 4 cores): CPU 1 MP 1.5 s, 12 MP 14 s. Still missing on that Mac: Safari and Chrome (do they have WebGPU?). Open question for Claude: would 2 threads help on 2 logical cores?
- [ ] **Mac Intel (10 years old)**: Safari and Chrome. It may have no WebGPU at all (old macOS / old GPU): then the page says "WebGPU: NOT AVAILABLE", and that *is* the result; still press "Run the speed check" (the CPU numbers at 12 MP matter most here) and copy the report.
- [x] ~~Windows, Firefox 160 on the RTX 40 machine~~ (reported 2 Dec; the Chrome report is the 12 Nov one already used): Firefox has WebGPU on Windows and gives the same parity numbers as Chrome (so `hardwareTolerance` covers it); edits are slower there (1 MP: ~100 ms against ~21 ms in Chrome; 12 MP: ~90–100 ms against ~50 ms), probably the readback, not measured. CPU 12 MP 2.6 s with 24 cores.
- [ ] **A Windows laptop with another GPU vendor** (Intel or AMD), Chrome and Firefox: the only vendor not yet measured.
- [x] ~~**iPhone**, Safari~~ (15 Nov: every filter within the software tolerances).
- [x] ~~An **Android phone**, Chrome~~ (15 Nov, Arm Mali: every filter within the software tolerances).
- [ ] **The playground itself** on each of the above (https://stefanomasneri.com/rullino/): load a sample, add 3 effects (a curve, a blur, a look), try Compare, Export. Is the status "On the GPU" or "On the CPU (reason)"? Anything black, slow or broken? A share link or the **Code** button's JSON goes with each problem.
- [ ] Optional, only on a machine that has Node 22 and pnpm: `pnpm report:parity` gives the same numbers as the page (the page is the easy way).

For each failure write down: machine, OS and browser versions, what you did, a screenshot.

## 2. GitHub settings (only you can)

- [ ] Repository description (the tagline), website (`https://stefanomasneri.com/rullino/`), topics (`webgpu`, `image-processing`, `photo-editing`, `typescript`, `lut`, `color-grading`, `konva`, `wgsl`: the list of #237), a social preview image (Settings > General; the playground screenshot at 1280x640 works).
- [x] ~~Enable **Discussions** (Settings > General > Features) for questions, so issues stay for bugs.~~
- [ ] Create the labels `good first issue` and `help wanted` and put them on two or three small real issues (Claude can write the issues).
- [ ] Branch protection on `main`: required check `test` (see CLAUDE.md Decisions).

## 3. npm (manual parts)

- [ ] **Keywords** (#240, in `main`, visible with the next release): decide whether `sharp-alternative` stays on `@rullino/web` and `@rullino/node`. `node` still uses sharp for JPEG / WebP output, so it can read as a stretch; removing it is a one-line change.
- [ ] **Download baseline** for #237 (Claude's network cannot reach `api.npmjs.org`): `curl -s https://api.npmjs.org/downloads/range/2026-10-01:2026-11-28/@rullino/web` (and `node`); note the real weekly numbers on #237, and whether the first ones are registry mirrors and bots.

- [ ] Trusted Publisher is set per package (CHANGELOG, "Releasing" step 1). Check the 7 packages once.
- [ ] For each package on npmjs.com the page shows the **README of the published version**, so a README fix only appears after a new release. After 0.7.0 look at each package page once.
- [ ] Optional: enable 2FA "authorization and publishing" on the account and the org (npm > Organization settings), and add a second maintainer to the `@rullino` org so the packages do not depend on one account.

## 4. Release 0.7.0

- [x] The PR "Docs for integrators + fixes" and the release PR (#158, version 0.7.0 and its CHANGELOG section) are merged.
- [x] ~~Tag `v0.7.0` pushed~~ (GitHub release of 12 Nov).
- [ ] Check on npm that all 7 packages show 0.7.0 and the READMEs render (badges, links).
- [ ] In a clean folder: `npm init -y && npm i @rullino/web` and run the getting-started snippet.

- [x] ~~0.7.0 contains the CLI, the CPU fallback and the benchmarks page~~ (checked 20 Nov: `npx rullino` works from npm).

## 5. Before the launch post

- [x] `docs/benchmarks.md` is written (from the #77 comments and `packages/web/bench/results.txt`). If you re-run `pnpm bench:web` / `pnpm bench:threads:web` on a newer release, tell Claude to update the numbers.

- [x] **konvaFilter** and the Filerobot example are done (in `main`; they reach npm with 0.7.0).
- [ ] Open the **Filerobot issue** (custom filters in the Filters tab) on https://github.com/scaleflex/filerobot-image-editor/issues, after 0.7.0 is on npm (the example needs it). Draft, to adapt in your own words:

  > **Title:** Let apps add filters to the Filters tab
  >
  > Filters are looked up by name in `Konva.Filters` (`filterStrToClass`), so an app can already register its own Konva filter and load it through `loadableDesignState: { filter: 'MyLook' }` or set it with `updateStateFnRef`. What it cannot do is show it in the Filters tab: the list is the hard-coded `AVAILABLE_FILTERS`. Would you accept a config option such as `[TOOLS.FILTERS]: { filters: [{ label, filterFn }] }` merged into that list? It is a small change, and it lets apps offer their own looks (for example LUT-based ones) next to the built-in ones. I can send a PR.
  >
  > Working example (colour looks as Konva filters, loaded by name and switched at run time): https://github.com/Stocastico/rullino/tree/main/examples/filerobot-looks

  The motivation and what was read are in [docs/design/filerobot.md](./docs/design/filerobot.md). Offer a PR only if you want to maintain it: a first contribution to someone else's repository speaks for you.
- [ ] Record a 20-30 s screen capture of the playground (split view, Compare with a step, film strip, Code button).
- [ ] Ask Claude for: the launch post draft (Show HN, r/webdev, r/javascript), the list of 3-5 teams on Konva or Fabric to write to.
- [ ] Reply policy: issues within 48 h for the first month (PLAN, Phase 3).
