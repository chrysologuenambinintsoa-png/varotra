// Impression locale : affiche le PDF généré par le backend dans une fenêtre
// dédiée et déclenche la boîte d'impression Windows (imprimantes thermiques
// incluses). Aucun service en ligne — tout reste local.
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { emitTo, listen } from "@tauri-apps/api/event";
import { invoke } from "./ipc";

/** Ouvre une fenêtre d'impression avec le PDF (facture, ticket, rapport). */
export async function printPdfWindow(pdfB64: string, title: string): Promise<void> {
  const label = "print-" + Math.random().toString(36).slice(2, 8);
  let unlistenReady: (() => void) | undefined;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  await new Promise<void>(async (resolve, reject) => {
    let settled = false;
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      unlistenReady?.();
      reject(error);
    };
    try {
      unlistenReady = await listen<string>("varotra-print-ready", async ({ payload }) => {
        if (payload !== label || settled) return;
        try {
          await emitTo(label, "varotra-print-document", { pdfB64, title });
          settled = true;
          if (timeout) clearTimeout(timeout);
          unlistenReady?.();
          resolve();
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      });
      timeout = setTimeout(() => fail(new Error("La fenêtre d’impression n’a pas pu être ouverte.")), 15_000);
      const win = new WebviewWindow(label, {
        url: "/?printWindow=1",
        title,
        width: 560,
        height: 720,
        resizable: true,
        center: true,
        visible: true,
        decorations: true,
      });
      void win.once<string>("tauri://error", ({ payload }) => {
        fail(new Error(payload || "La fenêtre d’impression n’a pas pu être ouverte."));
      });
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** Raccourcis sémantiques. */
export const printTicketHtml = (pdfB64: string) => printPdfWindow(pdfB64, "VAROTRA — Ticket");
export const printInvoiceHtml = (pdfB64: string) => printPdfWindow(pdfB64, "VAROTRA — Facture");

/** Sauvegarde un PDF exporté via une boîte de dialogue « Enregistrer ». */
export async function savePdf(pdfB64: string, defaultName: string): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({ defaultPath: defaultName, filters: [{ name: "PDF", extensions: ["pdf"] }] });
  if (!path) return null;
  await invoke("save_file", { path, contentB64: pdfB64 });
  return path;
}

/** Sauvegarde un contenu texte (CSV) via une boîte « Enregistrer ». */
export async function saveText(content: string, defaultName: string): Promise<string | null> {
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({ defaultPath: defaultName, filters: [{ name: "CSV", extensions: ["csv"] }] });
  if (!path) return null;
  const b64 = btoa(unescape(encodeURIComponent("\uFEFF" + content)));
  await invoke("save_file", { path, contentB64: b64 });
  return path;
}
