import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import ru from "./ru.json";

// Version 1 has one language; the structure is ready for kk, ky and en (SPEC N-6).
void i18n.use(initReactI18next).init({
  lng: "ru",
  fallbackLng: "ru",
  resources: { ru: { translation: ru } },
  interpolation: { escapeValue: false },
  returnNull: false,
});

export default i18n;
