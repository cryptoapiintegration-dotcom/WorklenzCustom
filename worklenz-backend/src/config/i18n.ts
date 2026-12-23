import i18next from "i18next";
import Backend from "i18next-fs-backend";
import fs from "fs";
import path from "path";

const PRELOAD_LANGUAGES = ["en", "de", "es", "pt", "alb", "zh", "pl", "fr", "it", "ru"];

let initialized = false;

export async function initializeI18n(): Promise<typeof i18next> {
  if (initialized) {
    return i18next;
  }

  const localesRoot = path.resolve(__dirname, "../public/locales");
  const localesPath = path.join(localesRoot, "{{lng}}/{{ns}}.json");
  // A language without a locale folder is not preloaded (missing files would make
  // init fail); it resolves through the "en" fallback until its folder exists.
  const preload = PRELOAD_LANGUAGES.filter(
    (lng) => lng === "en" || fs.existsSync(path.join(localesRoot, lng))
  );

  return new Promise((resolve, reject) => {
    i18next
      .use(Backend)
      .init(
        {
          fallbackLng: "en",
          preload,
          ns: ["notifications", "external"],
          defaultNS: "notifications",
          backend: {
            loadPath: localesPath,
          },
          interpolation: {
            escapeValue: false,
          },
        },
        (err) => {
          if (err) {
            return reject(err);
          }
          initialized = true;
          resolve(i18next);
        }
      );
  });
}

export default i18next;
