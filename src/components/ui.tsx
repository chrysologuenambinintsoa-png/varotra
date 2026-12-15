// Kit d'interface : champs, modales, badges, états vides, toasts, pagination.
import { type ReactNode, useEffect, useCallback, useId } from "react";
import { create } from "zustand";
import { useTranslation } from "react-i18next";
import { Icons, FontAwesomeIcon } from "@/components/icons";

export function Field(props: {
  label: string;
  children: ReactNode;
  error?: string | null;
  hint?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <div className={`field ${props.className ?? ""}`}>
      {props.label && (
        <label>
          {props.label} {props.required && <span className="req">*</span>}
        </label>
      )}
      {props.children}
      {props.hint && <span className="hint">{props.hint}</span>}
      {props.error && <span className="field-error">{props.error}</span>}
    </div>
  );
}

export function Modal(props: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  overlayClassName?: string;
}) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`modal-overlay ${props.overlayClassName ?? ""}`} onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className={`modal ${props.wide ? "wide" : ""} ${props.className ?? ""}`.trim()} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="modal-head">
          <h3 id={titleId}>{props.title}</h3>
          <span className="spacer" />
          <button className="btn ghost sm icon-only" onClick={props.onClose} aria-label="close">
            <FontAwesomeIcon icon={Icons.close} />
          </button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-foot">{props.footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={props.title}
      onClose={props.onCancel}
      footer={
        <>
          <button className="btn ghost" onClick={props.onCancel}>
            <FontAwesomeIcon icon={Icons.close} /> Annuler
          </button>
          <button className={`btn ${props.danger ? "danger" : "primary"}`} onClick={props.onConfirm}>
            <FontAwesomeIcon icon={Icons.check} /> Confirmer
          </button>
        </>
      }
    >
      <div className="row" style={{ alignItems: "flex-start" }}>
        <FontAwesomeIcon icon={Icons.info} style={{ fontSize: 20, color: "var(--amber-500)", marginTop: 2 }} />
        <span style={{ fontSize: 13.5 }}>{props.message}</span>
      </div>
    </Modal>
  );
}

export function Badge(props: { tone?: "green" | "red" | "amber" | "blue" | "gray"; children: ReactNode }) {
  return <span className={`badge ${props.tone ?? "gray"}`}>{props.children}</span>;
}

export interface OverviewMetric {
  label: string;
  value: string;
  icon: keyof typeof Icons;
  tone?: "icon-navy" | "icon-green" | "icon-orange" | "icon-red" | "icon-amber";
  detail?: string;
}

export function OverviewMetrics(props: { items: OverviewMetric[] }) {
  return (
    <div className="overview-metrics">
      {props.items.map((item) => (
        <div className={`kpi overview-metric ${item.tone ?? "icon-navy"}`} key={item.label}>
          <div className="kpi-icon"><FontAwesomeIcon icon={Icons[item.icon]} /></div>
          <div className="overview-metric-copy">
            <div className="kpi-label">{item.label}</div>
            <div className="kpi-value">{item.value}</div>
            {item.detail && <div className="kpi-sub">{item.detail}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState(props: { icon?: keyof typeof Icons | null; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      {props.icon !== null && (
        <div className="empty-icon">
          <FontAwesomeIcon icon={Icons[props.icon ?? "database"]} />
        </div>
      )}
      <h3>{props.title}</h3>
      {props.text && <p>{props.text}</p>}
      {props.action}
    </div>
  );
}

export function Spinner(props: { lg?: boolean; label?: string }) {
  return (
    <div className="center-loading">
      <div className={`spinner ${props.lg ? "lg" : ""}`} />
      {props.label && <div>{props.label}</div>}
    </div>
  );
}

export function TableSkeleton(props: { rows?: number }) {
  const rows = props.rows ?? 6;
  return (
    <div style={{ padding: 12 }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 34, marginBottom: 8, opacity: 1 - i * 0.1 }} />
      ))}
    </div>
  );
}

// ---- Toasts ----

export interface ToastItem {
  id: number;
  tone: "success" | "error" | "warning" | "info";
  title: string;
  message?: string;
}

interface ToastState {
  items: ToastItem[];
  push: (tone: ToastItem["tone"], title: string, message?: string) => void;
  dismiss: (id: number) => void;
}

let nextToastId = 1;

export const useToasts = create<ToastState>((set, get) => ({
  items: [],
  push: (tone, title, message) => {
    const id = nextToastId++;
    set({ items: [...get().items, { id, tone, title, message }] });
    setTimeout(() => get().dismiss(id), tone === "error" ? 8000 : 4500);
  },
  dismiss: (id) => set({ items: get().items.filter((t) => t.id !== id) }),
}));

export function toastSuccess(title: string, message?: string) {
  useToasts.getState().push("success", title, message);
}
export function toastError(title: string, message?: string) {
  useToasts.getState().push("error", title, message);
}
export function toastWarning(title: string, message?: string) {
  useToasts.getState().push("warning", title, message);
}
export function toastInfo(title: string, message?: string) {
  useToasts.getState().push("info", title, message);
}

export function ToastStack() {
  const { t } = useTranslation();
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  const icons = { success: Icons.check, error: Icons.close, warning: Icons.losses, info: Icons.info } as const;
  return (
    <div className="toast-stack">
      {items.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone}`} onClick={() => dismiss(toast.id)} role="status">
          <span className="toast-icon" aria-hidden="true">
            <FontAwesomeIcon icon={icons[toast.tone]} />
          </span>
          <div className="toast-content">
            <div className="toast-title">{toast.title}</div>
            {toast.message && <div className="toast-msg">{toast.message}</div>}
          </div>
          <button
            type="button"
            className="toast-dismiss"
            aria-label={t("common.close")}
            onClick={(event) => {
              event.stopPropagation();
              dismiss(toast.id);
            }}
          >
            <FontAwesomeIcon icon={Icons.close} />
          </button>
        </div>
      ))}
    </div>
  );
}

// ---- Pagination ----

export interface PageData<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export function pagesCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}

/** Hook : fermeture au clic extérieur (menus déroulants). */
export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const handler = useCallback(
    (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    },
    [ref, onClose],
  );
  useEffect(() => {
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [handler]);
}
