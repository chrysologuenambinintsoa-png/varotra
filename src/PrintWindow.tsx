import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

type PrintDocument = { pdfB64: string; title: string };

export function PrintWindow() {
  const [document, setDocument] = useState<{ url: string; title: string } | null>(null);
  const printStarted = useRef(false);
  const printFrameWindow = useRef<Window | null>(null);

  useEffect(() => {
    let objectUrl: string | undefined;
    let unlistenDocument: (() => void) | undefined;
    let active = true;
    const label = getCurrentWebviewWindow().label;

    void listen<PrintDocument>("varotra-print-document", ({ payload }) => {
      if (!active || typeof payload.pdfB64 !== "string" || typeof payload.title !== "string") return;
      const bytes = Uint8Array.from(atob(payload.pdfB64), (char) => char.charCodeAt(0));
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      window.document.title = payload.title;
      setDocument({ url: `${objectUrl}#toolbar=0&navpanes=0`, title: payload.title });
    }).then((unlisten) => {
      unlistenDocument = unlisten;
      if (active) return emitTo("main", "varotra-print-ready", label);
      unlisten();
    });

    return () => {
      active = false;
      unlistenDocument?.();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, []);

  useEffect(() => {
    window.addEventListener("afterprint", closeAfterPrint);
    return () => {
      window.removeEventListener("afterprint", closeAfterPrint);
      printFrameWindow.current?.removeEventListener("afterprint", closeAfterPrint);
    };
  }, []);

  return (
    <>
      <style>{`@page { margin: 0; }`}</style>
      <main style={{ width: "100vw", height: "100vh", overflow: "hidden", background: "#fff" }}>
        {document && (
          <iframe
            title={document.title}
            src={document.url}
            onLoad={(event) => {
              if (printStarted.current) return;
              printStarted.current = true;
              const frameWindow = event.currentTarget.contentWindow;
              if (!frameWindow) {
                console.error("Impossible d’accéder à la fenêtre PDF pour l’impression.");
                return;
              }
              printFrameWindow.current = frameWindow;
              frameWindow.addEventListener("afterprint", closeAfterPrint);
              window.setTimeout(() => {
                frameWindow.focus();
                frameWindow.print();
              }, 1000);
            }}
            style={{ width: "100%", height: "100%", border: 0 }}
          />
        )}
      </main>
    </>
  );
}

function closeAfterPrint() {
  void getCurrentWebviewWindow().close();
}
