import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { api } from "@/services/api";

type AuthFeatureIconName =
  | "receipt" | "dashboard" | "box" | "cart" | "tag" | "card"
  | "users" | "truck" | "warning" | "trend" | "calculator" | "settings";

const authFeatureGlyphs: Record<AuthFeatureIconName, ReactNode> = {
  receipt: (
    <>
      <path d="M6 3.5 8 5l2-1.5L12 5l2-1.5L16 5l2-1.5v17L16 19l-2 1.5L12 19l-2 1.5L8 19l-2 1.5z" />
      <path d="M14.5 8.5c0-1-1.1-1.7-2.5-1.7s-2.5.7-2.5 1.7 1 1.6 2.5 1.6 2.5.7 2.5 1.7-1.1 1.7-2.5 1.7-2.5-.7-2.5-1.7" />
      <path d="M12 5.8v10.4" />
    </>
  ),
  dashboard: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <rect x="14" y="14" width="6" height="6" rx="1" />
    </>
  ),
  box: (
    <>
      <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="m4.5 7.8 7.5 4.3 7.5-4.3M12 12.1V21" />
      <path d="m8 5.2 8 4.6" />
    </>
  ),
  cart: (
    <>
      <path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.5a2 2 0 0 0 2-1.6L21 8H6" />
      <circle cx="9.5" cy="19.5" r="1.2" />
      <circle cx="17.5" cy="19.5" r="1.2" />
    </>
  ),
  tag: (
    <>
      <path d="M20 13 12 21l-9-9V4h8z" />
      <circle cx="7.5" cy="8" r="1.2" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18" />
    </>
  ),
  users: (
    <>
      <path d="M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20" />
      <circle cx="9.5" cy="7.5" r="3.5" />
      <path d="M21 20v-1.5a4 4 0 0 0-3-3.9M15.5 4.2a3.5 3.5 0 0 1 0 6.7" />
    </>
  ),
  truck: (
    <>
      <path d="M3 6h11v12H3zM14 10h4l3 3v5h-7" />
      <circle cx="7" cy="19" r="2" />
      <circle cx="18" cy="19" r="2" />
    </>
  ),
  warning: (
    <>
      <path d="m10.3 4.2-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-2.8l-8-14a2 2 0 0 0-3.4 0z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  trend: (
    <>
      <path d="m3 17 6-6 4 4 8-8" />
      <path d="M15 7h6v6" />
    </>
  ),
  calculator: (
    <>
      <rect x="4" y="2.5" width="16" height="19" rx="2" />
      <path d="M8 6h8v3H8zM8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01" />
    </>
  ),
  settings: (
    <>
      <path d="M10 2.5h4l.6 2.4a8 8 0 0 1 1.7 1l2.4-.7 2 3.5-1.8 1.8a8 8 0 0 1 0 1.9l1.8 1.8-2 3.5-2.4-.7a8 8 0 0 1-1.7 1L14 20.5h-4l-.6-2.5a8 8 0 0 1-1.7-1l-2.4.7-2-3.5 1.8-1.8a8 8 0 0 1 0-1.9L3.3 8.7l2-3.5 2.4.7a8 8 0 0 1 1.7-1z" />
      <circle cx="12" cy="11.5" r="2.8" />
    </>
  ),
};

const authFeatureTiles: Array<{ icon: AuthFeatureIconName; color: string }> = [
  { icon: "receipt", color: "#ef5350" },
  { icon: "dashboard", color: "#ab47bc" },
  { icon: "box", color: "#fb8c00" },
  { icon: "cart", color: "#00acc1" },
  { icon: "tag", color: "#ec407a" },
  { icon: "card", color: "#1e88e5" },
  { icon: "users", color: "#26a69a" },
  { icon: "truck", color: "#7e57c2" },
  { icon: "warning", color: "#8d6e63" },
  { icon: "trend", color: "#43a047" },
  { icon: "calculator", color: "#3f51b5" },
  { icon: "settings", color: "#546e7a" },
];

function AuthFeatureIcon(props: { name: AuthFeatureIconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {authFeatureGlyphs[props.name]}
    </svg>
  );
}

export function AuthBrandPanel(props: {
  storeName?: string;
  logoPath?: string | null;
  slogan: string;
  softwareBrand?: boolean;
  showFeatures?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [logoSrc, setLogoSrc] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLogoSrc(null);
    if (props.softwareBrand || !props.logoPath) return () => { cancelled = true; };

    const extension = props.logoPath.split(".").pop()?.toLowerCase();
    const mimeTypes: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
    };
    const mimeType = extension ? mimeTypes[extension] : undefined;
    if (!mimeType) {
      console.error("Format de logo du magasin non pris en charge", props.logoPath);
      return () => { cancelled = true; };
    }

    void api.readFileB64(props.logoPath)
      .then((content) => {
        if (!cancelled) setLogoSrc(`data:${mimeType};base64,${content}`);
      })
      .catch((error: unknown) => {
        if (!cancelled) console.error("Impossible de charger le logo du magasin", error);
      });
    return () => { cancelled = true; };
  }, [props.logoPath, props.softwareBrand]);

  const brandName = props.softwareBrand ? "VAROTRA" : props.storeName?.trim() || t("auth.storeFallback");

  return (
    <aside className={`auth-side ${props.className ?? ""}`.trim()}>
      <div className="auth-brand-copy">
        <div className="auth-brand-lockup">
          <span className="auth-store-logo" role="img" aria-label={`Logo ${brandName}`}>
            {props.softwareBrand
              ? <img src="/brand/Varotra_icone.svg" alt="" />
              : logoSrc
                ? <img src={logoSrc} alt="" />
                : <FontAwesomeIcon icon={Icons.store} />}
          </span>
          {props.softwareBrand
            ? (
              <h2 className="auth-store-name auth-software-brand-name" aria-label="Varotra">
                <img src="/brand/Varotra_wordmark.svg" alt="" />
              </h2>
            )
            : <h2 className="auth-store-name">{brandName}</h2>}
        </div>
      </div>
      {props.showFeatures !== false && (
        <div className="auth-feature-grid" aria-hidden="true">
          {authFeatureTiles.map((tile, index) => (
            <span className="auth-feature-tile" style={{ backgroundColor: tile.color }} key={index}>
              <AuthFeatureIcon name={tile.icon} />
            </span>
          ))}
        </div>
      )}
      {props.slogan && <p className="auth-brand-footer">{props.slogan}</p>}
    </aside>
  );
}
