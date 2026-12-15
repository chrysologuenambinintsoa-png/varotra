import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { QRCodeSVG } from "qrcode.react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, Spinner, toastError, toastSuccess } from "@/components/ui";
import { Select } from "@/components/Select";
import { api, type RoleDefinition } from "@/services/api";
import { storedCloudClient } from "@/services/cloud";
import type { DeviceDto, PairingCodeDto, StoreDto } from "@/services/cloud-types";
import { useSession } from "@/stores/session";

const ONLINE_WINDOW_MS = 90_000;

function platformLabel(platform: string): string {
  if (platform === "windows") return "Windows";
  if (platform === "android") return "Android";
  return platform.toUpperCase();
}

function roleSnapshot(role: RoleDefinition) {
  if (!role.id) throw new Error("Ce rôle ne possède pas d'identifiant local.");
  return {
    local_role_id: role.id,
    role_code: role.code,
    name: role.name,
    permissions: role.permissions,
  };
}

export function DeviceManagement() {
  const { t } = useTranslation();
  const session = useSession();
  const client = useMemo(() => storedCloudClient(), []);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [stores, setStores] = useState<StoreDto[]>([]);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [devices, setDevices] = useState<DeviceDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deviceName, setDeviceName] = useState("");
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [pairing, setPairing] = useState<PairingCodeDto | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [editing, setEditing] = useState<DeviceDto | null>(null);
  const [editName, setEditName] = useState("");
  const [editStoreId, setEditStoreId] = useState("");
  const [editRoleId, setEditRoleId] = useState("");
  const [revoking, setRevoking] = useState<DeviceDto | null>(null);
  const [now, setNow] = useState(Date.now());

  const reload = async () => {
    if (!session.token || !client?.tokens) {
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [config, remoteStores, localRoles] = await Promise.all([
        api.syncConfigGet(session.token),
        client.api.listStores(),
        api.rolesList(session.token),
      ]);
      const linkedStoreId = config.storeId;
      setStores(remoteStores);
      setRoles(localRoles);
      setStoreId(linkedStoreId);
      if (linkedStoreId) {
        setDevices(await client.api.listDevices(linkedStoreId));
      } else {
        setDevices([]);
      }
      const firstRole = localRoles.find((role) => role.id)?.id ?? "";
      setSelectedRoleId((current) => current || firstRole);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void reload(); }, [session.token, client]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!pairing) return;
    const update = () => setRemainingSeconds(Math.max(0, Math.ceil((Date.parse(pairing.expires_at) - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [pairing]);

  const availableRoles = roles.filter((role) => Boolean(role.id));
  const linkedStoreName = stores.find((store) => store.id === storeId)?.name;

  const createCode = async () => {
    if (!client || !storeId || !deviceName.trim()) return;
    const role = availableRoles.find((item) => item.id === selectedRoleId);
    if (!role) {
      setError(t("settings.devices.roleRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await client.api.createPairingCode(storeId, {
        device_name: deviceName.trim(),
        role: roleSnapshot(role),
      });
      setPairing(created);
      toastSuccess(t("settings.devices.codeCreated"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const beginEdit = (device: DeviceDto) => {
    setEditing(device);
    setEditName(device.device_name);
    setEditStoreId(device.store_id);
    setEditRoleId(device.role_id ?? availableRoles[0]?.id ?? "");
    setError(null);
  };

  const saveEdit = async () => {
    if (!client || !editing) return;
    const role = availableRoles.find((item) => item.id === editRoleId);
    if (!role) {
      setError(t("settings.devices.roleRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.api.updateDevice(editing.id, {
        store_id: editStoreId,
        device_name: editName.trim(),
        role: roleSnapshot(role),
      });
      setEditing(null);
      await reload();
      toastSuccess(t("settings.devices.updated"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const revokeDevice = async () => {
    if (!client || !revoking) return;
    setBusy(true);
    try {
      await client.api.revokeDevice(revoking.id);
      setRevoking(null);
      await reload();
      toastSuccess(t("settings.devices.revoked"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!client?.tokens) {
    return (
      <section className="card">
        <div className="card-body">
          <EmptyState icon="server" title={t("settings.devices.adminConnectionRequired")} />
          <p className="muted">{t("settings.devices.adminConnectionHint")}</p>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="card">
        <div className="card-head">
          <div>
            <h3>{t("settings.devices.title")}</h3>
            <p className="muted">{linkedStoreName ?? t("settings.devices.unlinkedStore")}</p>
          </div>
          <span className="spacer" />
          {storeId && (
            <button className="btn primary sm" type="button" onClick={() => { setDeviceName(""); setPairing(null); setCreateOpen(true); }}>
              <FontAwesomeIcon icon={Icons.plus} /> {t("settings.devices.add")}
            </button>
          )}
          <button className="btn ghost sm icon-only" type="button" aria-label={t("common.refresh")} onClick={() => void reload()}>
            <FontAwesomeIcon icon={Icons.restore} />
          </button>
        </div>
        {error && <div className="card-body"><div className="license-error" role="alert">{error}</div></div>}
        {!storeId && !loading && <div className="card-body"><p>{t("settings.devices.linkStoreFirst")}</p></div>}
        {loading ? <div className="card-body"><Spinner label={t("common.loading")} /></div> : devices.length === 0 ? (
          storeId && <div className="card-body"><EmptyState icon="server" title={t("settings.devices.noDevices")} /></div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("settings.devices.deviceName")}</th>
                  <th>{t("settings.devices.role")}</th>
                  <th>{t("settings.devices.platform")}</th>
                  <th>{t("settings.devices.lastActivity")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {devices.map((device) => {
                  const active = device.status === "active";
                  const online = active && Boolean(device.last_seen_at)
                    && now - Date.parse(device.last_seen_at!) < ONLINE_WINDOW_MS;
                  return (
                    <tr key={device.id}>
                      <td>{device.device_name}</td>
                      <td>{device.role_name ?? device.role_code ?? "—"}</td>
                      <td>{platformLabel(device.platform)}</td>
                      <td>{device.last_seen_at ? new Date(device.last_seen_at).toLocaleString() : "—"}</td>
                      <td><Badge tone={!active ? "red" : online ? "green" : "gray"}>
                        {t(!active ? "settings.devices.revokedStatus" : online ? "settings.devices.online" : "settings.devices.offline")}
                      </Badge></td>
                      <td className="row-actions">
                        <button className="btn ghost sm" type="button" onClick={() => beginEdit(device)}>
                          <FontAwesomeIcon icon={Icons.edit} /> {t("common.edit")}
                        </button>
                        {active && <button className="btn ghost sm danger" type="button" onClick={() => setRevoking(device)}>
                          <FontAwesomeIcon icon={Icons.lock} /> {t("settings.devices.revoke")}
                        </button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {createOpen && (
        <Modal
          title={pairing ? t("settings.devices.pairingTitle") : t("settings.devices.addTitle")}
          onClose={() => { if (!busy) { setCreateOpen(false); setPairing(null); } }}
          wide={Boolean(pairing)}
          footer={!pairing ? <>
            <button className="btn ghost" type="button" onClick={() => setCreateOpen(false)}>{t("common.cancel")}</button>
            <button className="btn primary" type="button" disabled={busy || !deviceName.trim() || !selectedRoleId} onClick={() => void createCode()}>
              {busy ? t("common.loading") : t("settings.devices.generate")}
            </button>
          </> : undefined}
        >
          {!pairing ? (
            <div className="form-grid">
              <Field label={t("settings.devices.deviceName")} required>
                <input className="input" value={deviceName} maxLength={120} onChange={(event) => setDeviceName(event.target.value)} />
              </Field>
              <Field label={t("settings.devices.role")} required>
                <Select className="select" value={selectedRoleId} onChange={(event) => setSelectedRoleId(event.target.value)}>
                  {availableRoles.map((role) => <option key={role.id!} value={role.id!}>{role.name} ({role.code})</option>)}
                </Select>
              </Field>
            </div>
          ) : (
            <div className="device-pairing-layout">
              <div>
                <p>{t("settings.devices.manualInstructions")}</p>
                <div className="device-pairing-code" aria-label={pairing.code}>{pairing.code}</div>
                <p className={remainingSeconds === 0 ? "field-error" : "muted"}>
                  {remainingSeconds > 0
                    ? t("settings.devices.expiresIn", { minutes: Math.floor(remainingSeconds / 60), seconds: remainingSeconds % 60 })
                    : t("settings.devices.expired")}
                </p>
                <button
                  className="btn secondary"
                  type="button"
                  disabled={remainingSeconds === 0}
                  onClick={() => void navigator.clipboard.writeText(pairing.code).then(
                    () => toastSuccess(t("settings.devices.copied")),
                    (error: unknown) => toastError(error instanceof Error ? error.message : String(error)),
                  )}
                >
                  <FontAwesomeIcon icon={Icons.clipboard} /> {t("settings.devices.copyCode")}
                </button>
              </div>
              <div className="device-pairing-qr">
                <p>{t("settings.devices.qrInstructions")}</p>
                <QRCodeSVG value={JSON.stringify({ action: "PAIR_DEVICE", code: pairing.code })} size={220} level="M" />
              </div>
            </div>
          )}
          {error && <div className="license-error mt-2" role="alert">{error}</div>}
        </Modal>
      )}

      {editing && (
        <Modal
          title={t("settings.devices.editTitle")}
          onClose={() => { if (!busy) setEditing(null); }}
          footer={
            <>
              <button className="btn ghost" type="button" onClick={() => setEditing(null)}>{t("common.cancel")}</button>
              <button className="btn primary" type="button" disabled={busy || !editName.trim() || !editStoreId || !editRoleId} onClick={() => void saveEdit()}>
                {busy ? t("common.loading") : t("common.save")}
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label={t("settings.devices.deviceName")} required>
              <input className="input" value={editName} maxLength={120} onChange={(event) => setEditName(event.target.value)} />
            </Field>
            <Field label={t("settings.devices.store")} required>
              <Select className="select" value={editStoreId} onChange={(event) => setEditStoreId(event.target.value)}>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </Select>
            </Field>
            <Field label={t("settings.devices.role")} required>
              <Select className="select" value={editRoleId} onChange={(event) => setEditRoleId(event.target.value)}>
                {availableRoles.map((role) => <option key={role.id!} value={role.id!}>{role.name} ({role.code})</option>)}
              </Select>
            </Field>
          </div>
          {error && <div className="license-error mt-2" role="alert">{error}</div>}
        </Modal>
      )}

      {revoking && (
        <ConfirmDialog
          title={t("settings.devices.revokeTitle")}
          message={t("settings.devices.revokeConfirm", { name: revoking.device_name })}
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={() => void revokeDevice()}
        />
      )}
    </>
  );
}
