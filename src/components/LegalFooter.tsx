import { useTranslation } from "react-i18next";

export function LegalFooter(props: { className?: string }) {
  const { t } = useTranslation();

  return (
    <footer className={["legal-footer", props.className].filter(Boolean).join(" ")}>
      <div className="legal-footer-links">
        <span>{t("legalFooter.terms")}</span>
        <a href="mailto:contact@varotra.site" title="contact@varotra.site">
          {t("legalFooter.contact")}
        </a>
      </div>
      <span className="legal-footer-copyright">© {new Date().getFullYear()} VAROTRA</span>
    </footer>
  );
}
