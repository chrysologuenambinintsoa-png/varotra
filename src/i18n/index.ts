import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import fr from "./fr";
import en from "./en";
import mg from "./mg";

export const LANGUAGES = [
  { code: "fr", label: "Français", flag: "🇫🇷" },
  { code: "mg", label: "Malagasy", flag: "🇲🇬" },
  { code: "en", label: "English", flag: "🇬🇧" },
] as const;

export type LangCode = (typeof LANGUAGES)[number]["code"];

const resources = {
  fr: { translation: fr },
  mg: { translation: mg },
  en: { translation: en },
};

void i18n.use(initReactI18next).init({
  resources,
  lng: localStorage.getItem("varotra.lang") || "fr",
  fallbackLng: "fr",
  interpolation: { escapeValue: false },
});

export function setLanguage(lang: LangCode) {
  localStorage.setItem("varotra.lang", lang);
  void i18n.changeLanguage(lang);
}

export default i18n;
