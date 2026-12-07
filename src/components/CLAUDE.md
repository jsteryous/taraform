# UI patterns

- **Font sizes:** Use CSS tokens (`--text-2xs` → `--text-xl` defined in `:root`) — never arbitrary `rem` values. `check-css` enforces this.
- **Spacing & radii:** Use `--space-1` → `--space-8` (0.25rem steps to 2rem) for padding/margin/gap and `--radius-sm`/`--radius`/`--radius-lg`/`--radius-pill` for corners — in CSS and in `style={{}}` alike. The whole app was snapped onto this scale 2026-12-02, and `check-css` (a CI step before the build) fails on an off-scale value; hairline nudges under 0.2rem and layout sizes over 2.25rem are exempt. Prefer classes to new inline styles.
- **Icons:** Use Lucide React — never emoji icons.
- **Selects:** Use `<Select>` from `shared/Select.jsx` — never native `<select>`.
- **Confirms:** Use `useConfirm()` from `shared/ConfirmDialog.jsx` — never `confirm()`.
- **Config:** All client-specific UI (statuses, colors, tabs, visible fields, `leadSourceOptions`, `contactMethodOptions`) comes from `resolveConfig(currentClient)` in `clientConfig.js`. Never hardcode these values.
- **Blur-to-save:** All fields in ContactDetail save on blur, not on change. Draft state updates on `onChange`; `update()` / `updateMultiple()` / `updateCustomField()` fire on `onBlur` — all three come from `useDraftSave` (`hooks/useDraftSave.js`), which owns the optimistic-save/revert pattern. (`updateMultiField` wraps `update` for array-typed fields.)
- **CSS/JSX sync:** Run `npm run check-css` after adding or renaming a `className`. Flags missing classes and raw rem font-sizes (both exit 1). Dead CSS is informational only.
- **No recursive `setSending`.** If a send function owns a `setSending(true/false)` try/finally, inline any second API call — don't call the function recursively.

## `contacts` from context is ONE PAGE — never treat it as the whole set

`useApp().contacts` holds the loaded page(s) of the list (`PAGE_SIZE` = 50), not the client's contacts. Deriving any *answer* from it — "does this already exist", "what counties are there", "how many are X" — silently computes over ~50 rows and looks like it worked.

This shipped as a real bug twice: `ImportModal` de-duplicated a CSV against the loaded page (importing the rest as duplicates) and `AddContactModal`'s duplicate warning did the same. Both were also blind to addresses, because `property_addresses` isn't in `LIST_FIELDS`. Fixed 2026-08-05 with `fetchDedupIndex` / `fetchDuplicateCandidates` in `lib/contacts.js`.

Render it, page it, select from it. To *ask a question* about the client's contacts, query the DB — `StatsBar` and `Dashboard` already do this correctly and are the pattern to copy. (`ContactList`'s county dropdown is a known partial: it accumulates counties from loaded rows and never drops one, so the list fills in as you page rather than being wrong.)

## CSV import (ImportModal)

`ImportModal` only picks the importer. The land one is `modals/import/` (`LandImportModal` + a component per step) over the pure rules in `lib/landImport.js` — `autoMap`, `buildImportContacts` (rows → contacts; takes the workspace's first status as an argument), `planLandImport` (add / add phones / skip). Workspace settings follow the same shape: `modals/workspace/` over `lib/workspaceSettings.js`.

`parseCSVRaw` (`utils.js`) returns indexed rows for the column-mapping UI. `parseCSV` returns keyed objects. Duplicate detection uses Map-based lookups (O(n+m)) — do not revert to `.filter()` scan — over the corpus from `fetchDedupIndex(clientId)`, **not** over `contacts` (see above). Bulk inserts chunked at 500 rows.

**Workspaces with companies (banking) get a different importer** — `ImportModal` hands off to `BankingImportModal` when `resolveConfig().companies` is true. A relationship sheet is one *conversation* per row, so a row can become a company, a person, the link between them and a note. The rules are pure and tested in `lib/bankingImport.js` (`planBankingImport`); `runBankingImport` carries the plan out through `insertContact`/`addConnection`/`addNote`, so RLS and the link/note triggers apply exactly as for hand-entered data. Three decisions worth knowing before changing it:
- **Existing contacts are reused and never modified, and their notes are not re-added** — re-importing a sheet must not double every note. The preview lists the notes it is leaving out.
- **A note can't be backdated** (`contact_notes_stamp` forces `created_at = now()`), so the sheet's date and method go at the front of the note text.
- **Status values that aren't statuses are surfaced, not defaulted silently** — the preview asks what each one becomes (`statusAliases`).
- **A purchased business list (Data Axle) is the other shape:** one row per executive, no notes, no status. Its phone is the location's main line, so it maps to *Company phone* (on the company), not *Phone* (the person); the address goes to the company's `address` column (which puts it on the Dashboard map); website, industry, employees, sales and year established become the company's `custom_fields` (shown as fields on its page, not yet filterable). Status defaults to the first (Target). Because there are no notes, `importFollowUp` schedules nothing and every Target would be stranded, so the preview offers **First calls**: `planFirstCalls` spreads new, un-noted, on-cadence contacts over weekdays, N a day in sheet order — one per company, on its first new person (the cadence lives on people; a company only takes a hand-set date), or the person themselves for a row with no company. A company with no people gets no date; the visit-day card still offers it as a Target.
`parseCSVRaw` is a real RFC 4180 reader as of this change: Excel's CSVs carry a BOM, line breaks inside quoted cells and `""` escapes, all of which the old split-on-newline parser got wrong.

## Offers ↔ contact status (OffersTab)

Contact status is auto-derived from the latest offer (by `createdAt`): `Pending`/`Countered` → "Offer Made", `Rejected` → "Offer Rejected/NFS", `Accepted` → "UC". Pre-offer (`New Lead`, `Contacted`) and terminal (`Closed`, `Dead/Pass`) states stay manual via the header dropdown.

**Stats pills count contacts, never child rows.** Every pill in `StatsBar` counts `property_crm_contacts` in the pill's status, so the number always matches the list you get by clicking it. The `offers` pill briefly counted `contact_offers` rows instead and drifted — offer rows are permanent, but the contact moves on to Offer Rejected/NFS, UC, Dead/Pass, so the pill read 7 while the filtered list showed 3.

When mutating offers, batch any contact-status change with the offers update into a single `onChangeMultiple({ offers, status })` call. Sequential `onOffersChange` + `onChangeMultiple` calls race through `useDraftSave`'s `draftRef.current` and the second clobbers the first — caused a stale-render bug where the inline status dropdown didn't reflect the new value until re-mount.

## Phones (2026-12-07)

- **Modals track `visualViewport`.** `Modal.jsx` pins its overlay to the visible rectangle, and `.modal-content` caps its height at the overlay. `100vh` / `height: 100%` measure the layout viewport, which a phone's keyboard and Safari's toolbar cover without shrinking — that is how Add Contact's Save button ended up below the screen. Don't reintroduce an inline `max-height` on `.modal-content`; Modal passes its `maxHeight` prop as `--modal-max-h` so the stylesheet can cap it.
- **Every text input is 16px under 768px.** iOS zooms the page on focus of anything smaller and stays zoomed. The rule in `index.css` is a blanket selector on purpose — a class list misses the next new input.
- **ContactDetail stacks summary → Notes → details → Ways In under 968px** (CSS `order`). `.detail-mobile-summary` is read-only (name, works-at, tap-to-call, follow-up date); all editing stays in the sidebar, which it scrolls to.
- **Add Contact closes on save and offers the new contact in a toast** ("Saved Acme · Open"), rather than opening it: entering a run of businesses must not mean backing out of each one. Person/Company stays as last picked. A "saved, but the note/link failed" warning carries the same Open button. `showToast(msg, variant, { action: { label, onClick } })` is the general form; a toast with an action stays up 7s and has a dismiss button.
