import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@/services/ipc";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";

export function WindowTitleBar() {
  const { t } = useTranslation();
  const win = isTauri() ? getCurrentWindow() : null;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!win) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    const syncMaximizedState = () => {
      void win.isMaximized()
        .then((value) => {
          if (active) setMaximized(value);
        })
        .catch((error: unknown) => console.error("Impossible de lire l'état de la fenêtre :", error));
    };

    syncMaximizedState();
    void win.onResized(syncMaximizedState)
      .then((stopListening) => {
        if (active) unlisten = stopListening;
        else stopListening();
      })
      .catch((error: unknown) => console.error("Impossible de suivre le redimensionnement de la fenêtre :", error));

    return () => {
      active = false;
      unlisten?.();
    };
  }, [win]);

  return (
    <header className="window-titlebar">
      <div className="window-titlebar-drag" />
      <div className="window-titlebar-controls window-controls">
        {win && <>
        <button className="window-btn" onClick={() => void win.minimize()} title={t("layout.minimize")} aria-label={t("layout.minimize")}>
          <FontAwesomeIcon icon={Icons.minimize} />
        </button>
        <button
          className="window-btn"
          onClick={async () => {
            await win.toggleMaximize();
            setMaximized(await win.isMaximized());
          }}
          title={maximized ? t("layout.restore") : t("layout.maximize")}
          aria-label={maximized ? t("layout.restore") : t("layout.maximize")}
        >
          <FontAwesomeIcon icon={Icons.maximize} />
        </button>
        <button className="window-btn close" onClick={() => void win.close()} title={t("layout.closeWindow")} aria-label={t("layout.closeWindow")}>
          <FontAwesomeIcon icon={Icons.close} />
        </button>
        </>}
      </div>
    </header>
  );
}
