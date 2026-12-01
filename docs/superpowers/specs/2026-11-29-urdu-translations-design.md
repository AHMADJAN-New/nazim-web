# Urdu translations for the Pakistan launch

**Date:** 2026-11-29
**Status:** Pending user review
**Approach:** Add `ur` to the current TypeScript locale system, draft from English, native review

## Problem

Nazim is launching in Pakistan. The UI supports English (`en`), Pashto (`ps`), Dari (`fa`), and Arabic (`ar`). There is no Urdu locale. Language codes are hardcoded in the switcher copies, `t()`, report payloads, and the translation Excel export. Pakistani schools need the whole product in Urdu: app screens, public website, help center, and PDF/Excel report labels.

## Goals

1. Add Urdu (`ur`, native name اردو) as a fifth language, right-to-left, selectable everywhere a language can be chosen.
2. Cover the whole app before launch: about 70 UI modules, the public website, about 134 help-center articles, and report labels.
3. Draft every string from English, with a locked Pakistan school glossary.
4. Keep English fallback so a missing Urdu string never blanks the screen.
5. Give a native reviewer a manifest and an Urdu column in the translation export. TypeScript files stay the source of truth.

## Non-goals

- Replacing the translation system with another i18n library.
- Seeding Urdu from Dari or Pashto. Those registers use Afghan school terms and are the wrong source.
- Translating user-entered data (student names, school names, notes).
- Changing currency, phone formats, or the academic calendar. Digits in the UI stay Western `0-9`.
- Changing the font used by Pashto, Dari, or Arabic.

## Decisions

| Topic | Decision |
| --- | --- |
| Locale code | `ur` |
| Direction | RTL, same path as `ar`, `ps`, and `fa` |
| Source language | English only |
| Font | Self-hosted Noto Nastaliq Urdu when the language is `ur`. Fallback stack: Bahij Nassim, then Noto Sans Arabic |
| Other RTL fonts | Unchanged (Bahij Nassim) |
| Digits | Western `0-9` |
| Product name | Stays `Nazim` |
| Missing Urdu key | English text. In development and tests, prefix `[EN]` (current `t()` behavior) |
| Source of truth | `*.ur.ts` files and help-center `ur` markdown. The spreadsheet is a review aid |
| Review state | `URDU_MANIFEST.md`: each module and help-center folder is `draft` or `reviewed` |

## Architecture

Urdu uses the existing per-page layout. Each English module gets a twin, for example `attendance.en.ts` and `attendance.ur.ts`. A new `frontend/src/lib/translations/ur.ts` merges those modules the same way `en.ts` merges English.

`Language` becomes `'en' | 'ps' | 'fa' | 'ar' | 'ur'`. `RTL_LANGUAGES` includes `ur`. `loadTranslation` lazy-loads `ur` the same way it loads Pashto, Dari, and Arabic. English stays loaded as the fallback.

`getFontClass('ur')` returns a Urdu font class, not `font-arabic`. The stylesheet for that class sets Noto Nastaliq Urdu and a larger line height, because Nastaliq needs more vertical room. If the font file fails to load, the stack falls through to Bahij Nassim and Noto Sans Arabic.

Switcher options are duplicated today in the app header, landing page, about, privacy, terms, public website header, organization admin, and platform admin. Those screens read one shared list in `frontend/src/lib/languages.ts` so Urdu is added once: label `اردو`, code `ur`.

A glossary file locks Pakistan school terms and words that stay in English. The checker and the translators both use it.

`URDU_MANIFEST.md` lists every UI module and every help-center folder with status `draft` or `reviewed`. New Urdu files start as `draft`.

Help-center articles live at `backend/resources/help-center/articles/{folder}/ur/{slug}.md`. If the Urdu file is missing, the article shown is the English one.

PDF and Excel report language allow-lists accept `ur` in the same change as the frontend picker. An Urdu report request must not be rejected as an unknown language.

The translation Excel export adds an `ur` column. Import accepts that column and still accepts older sheets that omit it.

## Glossary (starting set)

UI copy is short Pakistani school Urdu, not literary prose. Locked terms:

| English | Urdu |
| --- | --- |
| student | طالب علم |
| students | طلبہ |
| class | جماعت |
| section | سیکشن |
| subject | مضمون |
| teacher | استاد |
| staff | عملہ |
| school | اسکول |
| attendance | حاضری |
| present | حاضر |
| absent | غیر حاضر |
| fee | فیس |
| exam | امتحان |
| marks | نمبر |
| certificate | سند |
| report | رپورٹ |
| library | لائبریری |
| hostel | ہاسٹل |
| dashboard | ڈیش بورڈ |
| save | محفوظ کریں |
| cancel | منسوخ |
| delete | حذف کریں |
| search | تلاش |

Leave unchanged: `Nazim`, `PDF`, `Excel`, `email`, `SMS`, `ID`.

`{placeholder}` tokens are copied exactly. Word order may change to fit Urdu grammar. The set of placeholder names must match the English string.

## Draft and review flow

1. Write the glossary, the shared language list, the `ur` loader, the font, the checker, and the manifest before translating page copy.
2. Translate shared chrome first: common, navigation, toasts, forms, validation. Then page modules, then the public website, then help-center articles, then report labels.
3. Each `*.ur.ts` file keeps the same keys as its English twin. No empty strings.
4. The checker compares each English module with its Urdu twin. It fails when an English key has no Urdu key, an Urdu string is empty, or the `{placeholder}` names differ.
5. A reviewer reads the app in Urdu. Gaps show as English with an `[EN]` prefix in development. Bulk edits can be prepared from the Excel `ur` column, then written back into the `.ur.ts` files.
6. A module moves from `draft` to `reviewed` only after a native reviewer accepts it and the checker passes.

## Error handling

- A saved `nazim-language` value outside `en | ps | fa | ar | ur` resolves to English.
- If the Urdu bundle fails to load, `t()` uses English. The screen does not go blank.
- A key present in English and missing in Urdu returns the English string. Development and test builds prefix `[EN]` and warn once per key.
- A key missing in both languages keeps the current behavior: `[MISSING: key]` in strict mode, humanized label in production.
- Report APIs accept `ur`. They do not return a validation error for that code.
- A missing Urdu help article serves the English article.

## Testing

- Unit: `isRTL('ur')` is true, direction is `rtl`, `getFontClass('ur')` is the Urdu class, `t()` returns the Urdu string when the key exists, and `t()` returns English when the Urdu key is absent.
- Checker script: key parity, non-empty Urdu strings, and placeholder parity across all modules that have an English file.
- Manual: switch to Urdu and confirm `dir="rtl"`, sidebar side, Nastaliq (or the fallback stack), one form, and one toast.
- One PDF or Excel report with language `ur` is accepted and renders Urdu labels.
- One help article with an Urdu file renders Urdu. One article without an Urdu file renders English.

## Implementation order

1. **Plumbing.** `Language` union, RTL, font class and self-hosted font, shared language list, `ur.ts` merger, glossary, manifest, checker, Excel `ur` column, report language allow-list, help-center English fallback.
2. **Chrome.** Shared modules (`common`, `nav`, `toast`, `forms`, `validation`, and the other `shared/` files).
3. **Pages.** Every `pages/*.en.ts` twin, plus website public and admin strings.
4. **Help center.** `ur` markdown for each existing English article, folder by folder.
5. **Reports.** Urdu labels on PDF and Excel generators that currently branch on `en | ps | fa | ar`.

Each step leaves the app runnable. Until a module is drafted, its strings fall back to English.

## Files

- `frontend/src/lib/i18n.ts` — locale, loader, RTL, font class
- `frontend/src/lib/languages.ts` — shared list consumed by header, landing, public site, org admin, and platform admin
- `frontend/src/lib/translations/ur.ts` and `**/*.ur.ts` twins of each English module
- `frontend/src/lib/translations/urdu/glossary.ts` — locked terms
- `frontend/src/lib/translations/URDU_MANIFEST.md` — draft / reviewed
- `frontend/src/lib/translations/importExport.ts` — optional `ur` column
- Report language unions in `frontend/src/lib/api/client.ts` and the backend report validators
- `backend/resources/help-center/articles/**/ur/*.md`
- Checker script under `scripts/i18n/`
