# TODO Stefano

Solo ciò che può fare il maintainer, e solo ciò che è ancora aperto: una voce fatta si toglie. Aggiornato il 29 dicembre 2026 (0.9.0 è su npm; di `mcp` c'è il segnaposto 0.0.0, wiki pubblicata, Discussions e milestone attive, `main` protetto).

## 1. Release 0.10.0 (pronta in `main`)

- [ ] Sul PC con la RTX: `git checkout main && git pull && pnpm install && pnpm typecheck && pnpm test:all`.
- [ ] Se è tutto verde: `git tag v0.10.0 origin/main && git push origin v0.10.0`. Al resto pensa `release.yml` (`mcp` esce per ultimo; se un pacchetto fallisce, rilanciando il workflow escono solo quelli mancanti).
- [ ] Dopo, in una cartella vuota: `npm init -y && npm i @rullino/web @rullino/node`, poi `npx rullino --help`.
- [ ] Se non l'hai già fatto: `npm deprecate @rullino/mcp@0.0.0 "placeholder"`.

## 2. Con la tua macchina

- [ ] `git pull`, `pnpm install`, `pnpm typecheck`, `pnpm test:all`, poi **`pnpm test:browser` sull'RTX**: le tolleranze hardware vengono dai tuoi numeri del 3 dicembre, ma la suite completa non è stata rilanciata dopo.
- [ ] **Controllo hardware** (solo browser): apri <https://stefanomasneri.com/rullino/check/>, premi i tre pulsanti, incolla il report su #209 con macchina e versioni. Mancano: Firefox sul Mac M1; Safari e Chrome sul Mac Intel; un portatile Windows con GPU Intel o AMD. Se dice "WebGPU: NOT AVAILABLE" è comunque un risultato: fai il test di velocità.
- [ ] **Il playground** (<https://stefanomasneri.com/rullino/>) sulle stesse macchine: carica una foto, aggiungi tre effetti, prova Compare ed Export. Per ogni problema: macchina, browser, link di condivisione, screenshot.

## 3. File che servono a Claude

- [ ] **Calibrazione Lightroom** (#198): 2 o 3 tuoi preset `.xmp` e, per ciascuno, la stessa foto esportata da Lightroom in JPEG sRGB, più la foto originale. Finché mancano, le scale dell'importatore sono stime.
- [ ] **Un JPEG Ultra HDR vero** da un telefono Pixel o Samsung (#182): il lettore non ne ha mai visto uno.
- [ ] **Testo della licenza CC BY 4.0** (#204): salva <https://creativecommons.org/licenses/by/4.0/legalcode.txt> come `spec/LICENSE-CC-BY-4.0.txt`.

## 4. Da leggere e decidere

- [ ] [STABILITY.md](./STABILITY.md): la bozza della politica per la 1.0 (#200). Accetta, cambia o scarta.
- [ ] [docs/design/api-audit.md](./docs/design/api-audit.md): cosa resta pubblico.
- [ ] Epiche vecchie #66 e #67: chiuderle come "not planned" con un link a #165?
- [ ] #100 (blocco di Dawn in CI): se dopo #223 non l'hai più visto, chiudila.

## 5. GitHub, dal browser

- [ ] Fissa #165 (pagina dell'issue → *Pin issue*).
- [ ] Topic da aggiungere: `photo-editing`, `lut`, `color-grading`, `konva`. Immagine social (Settings → General): `docs/playground.jpg` ritagliata a 1280×640.
- [ ] Attiva gli avvisi di Dependabot (Settings → Code security).
- [ ] Facoltativo: colori delle etichette nuove (sono grigie), etichetta `v0.14` da cancellare, categoria *RFCs* nelle Discussions.
- [ ] Cancella il branch `claude/relaxed-rubin-vy6qzn`: il suo unico commit non unito è già riportato in questo file.
- [ ] Facoltativo, npm: 2FA "authorization and publishing" e un secondo maintainer dell'organizzazione `@rullino`.

## 6. Lancio (#237), quando vuoi

- [ ] Numeri di partenza: `curl -s https://api.npmjs.org/downloads/range/2026-10-01:2026-12-31/@rullino/web` (e `node`), da annotare su #237.
- [ ] Registra 20-30 secondi del playground (vista divisa, Compare, film strip, pulsante Code).
- [ ] Apri la issue su [Filerobot](https://github.com/scaleflex/filerobot-image-editor/issues). Bozza, da adattare con parole tue:

  > **Title:** Let apps add filters to the Filters tab
  >
  > Filters are looked up by name in `Konva.Filters` (`filterStrToClass`), so an app can already register its own Konva filter and load it through `loadableDesignState: { filter: 'MyLook' }` or set it with `updateStateFnRef`. What it cannot do is show it in the Filters tab: the list is the hard-coded `AVAILABLE_FILTERS`. Would you accept a config option such as `[TOOLS.FILTERS]: { filters: [{ label, filterFn }] }` merged into that list? It is a small change, and it lets apps offer their own looks (for example LUT-based ones) next to the built-in ones. I can send a PR.
  >
  > Working example (colour looks as Konva filters, loaded by name and switched at run time): https://github.com/Stocastico/rullino/tree/main/examples/filerobot-looks

  Motivi e dettagli in [docs/design/filerobot.md](./docs/design/filerobot.md).
- [ ] Chiedi a Claude la bozza del post di lancio (Show HN, r/webdev, r/javascript) e una lista di 3-5 team che usano Konva o Fabric.
