Locale maintenance
==================

English (`public/locales/en`) defines the translation keys. Every namespace and
key must also exist in Albanian (`alb`), German, Spanish, French, Italian, Polish,
Portuguese, Russian (`ru`), and Simplified Chinese. Preserve `{{interpolation}}`
variables.

Run `npm run prebuild` to validate JSON, check source usage, compare all languages,
and detect copied English text. These checks and the locale regression tests run
before builds and fail on errors.
Run `npm run locales:test` for the localization checker and reported-key regressions.
Frontend resource checks always run, including in frontend-only checkouts and
Docker builds. The regression tests also validate sibling backend locale copies
when `worklenz-backend/src/public/locales` exists; when it is absent, they report
that only frontend resources are being checked. Missing files within a present
backend locale directory still fail validation. Pull request CI builds the
frontend Dockerfile using only `worklenz-frontend` as its context.

The source usage check resolves literal calls bound to `useTranslation`, aliases,
namespace constants, explicit namespace overrides, and key prefixes. It also
checks translators passed through import wizard components. Dynamic keys and
translators passed through other props require review; the static check cannot
resolve them. A `defaultValue` does not replace adding a translated key.

The backend's `src/public/locales` contains older overlapping UI namespaces served
in development. When adding keys in a namespace present there, update its copies
for all supported languages too. Frontend locale files are copied into frontend builds.

Plural forms: i18next picks the suffix from the language's CLDR plural rules.
English needs `key_one` and `key_other`. Polish and Russian need four forms:
`key_one`, `key_few`, `key_many`, and `key_other`. Russian rules: `_one` for
numbers ending in 1 except 11 (1, 21, 101), `_few` for numbers ending in 2-4
except 12-14 (2, 23, 104), `_many` for 0, 5-20 and numbers ending in 0 or 5-9
(5, 11, 25, 100), and `_other` for fractions (1.5). Extra `_few`/`_many` keys
beyond the English source are accepted by `locales:compare`.

Russian text uses the formal "вы" form, sentence case like the English source,
and the shared glossary (for example task = задача, project = проект,
workspace = рабочее пространство, team = команда). Do not machine-translate it with `translate-locales.py`;
the script's Russian entry only exists so its glossary stays complete.

Only allow identical English values for technical identifiers or valid shared
spellings; language-specific exceptions belong in `LANGUAGE_SOURCE_VALUES` in
`check-untranslated-locales.js`.

The development missing-key handler waits for initialization and namespace
loading before warning. With React Suspense disabled, an early render can use
a fallback while resources load; this is not a missing translation. The handler
still warns for unresolved keys after loading finishes.
