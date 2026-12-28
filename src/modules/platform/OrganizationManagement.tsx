import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { Icons } from "@/components/icons";
import { Badge, ConfirmDialog, EmptyState, Field, Modal, Spinner, TableSkeleton, toastError, toastSuccess, toastWarning } from "@/components/ui";
import { Select } from "@/components/Select";
import { CloudError, type CloudClient } from "@/services/cloud";
import { api } from "@/services/api";
import { useApp } from "@/stores/app";
import { platformErrorMessage } from "@/modules/platform/errors";
import type {
  CreateStoreBody,
  DeviceDto,
  InvitationCreatedDto,
  InvitationDto,
  LicenseStatusDto,
  MemberDto,
  RegisterDto,
  RegisterSummaryDto,
  StoreDto,
} from "@/services/cloud-types";

type StoreData = {
  license: LicenseStatusDto;
  devices: DeviceDto[];
  registers: RegisterDto[];
  registerSummaries: RegisterSummaryDto[];
  members: MemberDto[];
  invitations: InvitationDto[];
};

const INVITABLE_ROLES = ["admin", "manager", "stock_manager", "accountant", "cashier"] as const;
const emptyStore = (): CreateStoreBody => ({
  name: "",
  legal_name: "",
  address: "",
  city: "",
  country: "Madagascar",
});

export function OrganizationManagement(props: { client: CloudClient }) {
  const { t } = useTranslation();
  const localLicense = useApp((state) => state.bootStatus?.licenseStatus ?? null);
  const [stores, setStores] = useState<StoreDto[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [data, setData] = useState<StoreData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedLoadId = useRef(0);
  const [storeForm, setStoreForm] = useState<CreateStoreBody | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteContact, setInviteContact] = useState("");
  const [inviteRole, setInviteRole] = useState<(typeof INVITABLE_ROLES)[number]>("cashier");
  const [invitationCreated, setInvitationCreated] = useState<InvitationCreatedDto | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { kind: "device"; device: DeviceDto }
    | { kind: "member"; member: MemberDto }
    | { kind: "invitation"; invitation: InvitationDto }
    | null
  >(null);
  const [busy, setBusy] = useState(false);
  const [cloudLicenseToken, setCloudLicenseToken] = useState("");

  const activeStoreCount = useMemo(
    () => stores?.filter((store) => store.status === "active" && store.role_code === "owner").length ?? 0,
    [stores],
  );
  const selectedStore = stores?.find((store) => store.id === selectedId) ?? null;
  const duplicateStoreName = useMemo(() => {
    const name = storeForm?.name.trim().toLocaleLowerCase();
    if (!name) return false;
    return Boolean(stores?.some((store) =>
      store.status === "active"
      && store.name.trim().toLocaleLowerCase() === name
    ));
  }, [storeForm?.name, stores]);

  const loadStores = useCallback(async () => {
    setError(null);
    try {
      const next = await props.client.api.listStores();
      setStores(next);
      setSelectedId((current) => next.some((store) => store.id === current) ? current : next[0]?.id ?? "");
    } catch (e) {
      setStores(null);
      setError(platformErrorMessage(e, t("platform.connectionError")));
    }
  }, [props.client, t]);

  const loadSelected = useCallback(async (storeId = selectedId) => {
    const loadId = ++selectedLoadId.current;
    if (!storeId) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [license, devices, registers, registerSummaries, members, invitations] = await Promise.all([
        props.client.api.licenseStatus(storeId).catch((error: unknown) => {
          if (error instanceof CloudError
            && (error.status === 404 || error.message === "aucune licence pour ce magasin")) {
            return { status: "none" } satisfies LicenseStatusDto;
          }
          throw error;
        }),
        props.client.api.listDevices(storeId),
        props.client.api.listRegisters(storeId),
        props.client.api.registersSummary(storeId, 30),
        props.client.api.listMembers(storeId),
        props.client.api.listInvitations(storeId),
      ]);
      if (loadId !== selectedLoadId.current) return;
      setData({ license, devices, registers, registerSummaries, members, invitations });
    } catch (e) {
      if (loadId !== selectedLoadId.current) return;
      setData(null);
      setError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      if (loadId === selectedLoadId.current) setLoading(false);
    }
  }, [props.client, selectedId, t]);

  useEffect(() => { void loadStores(); }, [loadStores]);
  useEffect(() => { void loadSelected(); }, [loadSelected]);

  const refresh = async () => {
    await loadStores();
    await loadSelected(selectedId);
  };

  const createStore = async () => {
    if (!storeForm?.name.trim()) return;
    const normalizedName = storeForm.name.trim().toLocaleLowerCase();
    if (stores?.some((store) => store.status === "active" && store.name.trim().toLocaleLowerCase() === normalizedName)) {
      toastError(t("organization.storeNameAlreadyUsed"));
      return;
    }
    const maxStores = data?.license.max_stores;
    if (maxStores !== null && maxStores !== undefined && activeStoreCount >= maxStores) {
      toastWarning(t("organization.storeLimitReached", { count: maxStores }));
      return;
    }
    setBusy(true);
    try {
      const created = await props.client.api.createStore({
        ...storeForm,
        name: storeForm.name.trim(),
      });
      setStoreForm(null);
      await loadStores();
      setSelectedId(created.id);
      toastSuccess(t("organization.storeCreated"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  const createInvitation = async () => {
    if (!selectedId || !inviteContact.trim()) return;
    setBusy(true);
    try {
      const created = await props.client.api.createInvitation(selectedId, {
        email_or_phone: inviteContact.trim(),
        role_code: inviteRole,
      });
      setInvitationCreated(created);
      setInviteOpen(false);
      setInviteContact("");
      await loadSelected();
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  const claimCloudLicense = async () => {
    if (!selectedId) return;
    setBusy(true);
    try {
      const token = cloudLicenseToken.trim() || await api.licenseCloudEntitlementToken();
      if (!token) {
        throw new Error(t("organization.cloudLicenseTokenRequired"));
      }
      await props.client.api.claimLicense({ store_id: selectedId, token });
      setCloudLicenseToken("");
      await loadSelected();
      toastSuccess(t("organization.cloudLicenseActivated"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  const runAction = async () => {
    if (!pendingAction || !selectedId) return;
    setBusy(true);
    try {
      if (pendingAction.kind === "device") {
        await props.client.api.revokeDevice(pendingAction.device.id);
      } else if (pendingAction.kind === "member") {
        await props.client.api.updateMember(selectedId, pendingAction.member.user_id, { status: "suspended" });
      } else {
        await props.client.api.revokeInvitation(pendingAction.invitation.id);
      }
      setPendingAction(null);
      await loadSelected();
      toastSuccess(t("organization.changeSaved"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  const changeMemberRole = async (member: MemberDto, role_code: string) => {
    if (!selectedId || role_code === member.role_code) return;
    try {
      await props.client.api.updateMember(selectedId, member.user_id, { role_code });
      await loadSelected();
      toastSuccess(t("organization.changeSaved"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    }
  };

  const changeMemberStatus = async (member: MemberDto) => {
    if (!selectedId) return;
    try {
      await props.client.api.updateMember(selectedId, member.user_id, {
        status: member.status === "active" ? "suspended" : "active",
      });
      await loadSelected();
      toastSuccess(t("organization.changeSaved"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    }
  };

  const bindRegister = async (register: RegisterDto, deviceId: string, userId: string) => {
    if (!selectedId || !deviceId || !userId) return;
    setBusy(true);
    try {
      await props.client.api.bindRegister(selectedId, register.id, { device_id: deviceId, user_id: userId });
      await loadSelected();
      toastSuccess(t("organization.registerBound"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  const unbindRegister = async (register: RegisterDto) => {
    if (!selectedId) return;
    setBusy(true);
    try {
      await props.client.api.unbindRegister(selectedId, register.id);
      await loadSelected();
      toastSuccess(t("organization.registerUnbound"));
    } catch (e) {
      toastError(platformErrorMessage(e, t("platform.connectionError")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card mb-2" aria-labelledby="organization-management-title">
      <div className="card-head">
        <h3 id="organization-management-title">{t("organization.title")}</h3>
        <span className="spacer" />
        <button className="btn ghost sm" disabled={loading} onClick={() => void refresh()}>
          <FontAwesomeIcon icon={Icons.restore} /> {t("common.refresh")}
        </button>
        <button className="btn primary sm" disabled={!stores} onClick={() => setStoreForm(emptyStore())}>
          <FontAwesomeIcon icon={Icons.add} /> {t("organization.addStore")}
        </button>
      </div>
      <div className="card-body">
        <div className="row wrap">
          <Field label={t("organization.establishment")}>
            <Select className="select" value={selectedId} disabled={!stores || stores.length === 0} onChange={(e) => setSelectedId(e.target.value)}>
              {(stores ?? []).map((store) => <option key={store.id} value={store.id}>{store.name} ({store.store_code})</option>)}
            </Select>
          </Field>
          {selectedStore && <Badge tone={selectedStore.status === "active" ? "green" : "gray"}>{selectedStore.status}</Badge>}
        </div>
        {error && <div className="license-error platform-organization-error mt-1" role="alert">{error}</div>}
        {!stores && !error && <Spinner label={t("common.loading")} />}
        {stores?.length === 0 && <EmptyState icon="store" title={t("organization.noStores")} />}
      </div>

      {loading && <TableSkeleton rows={3} />}
      {data && (
        <>
          <div className="card-body">
            <div className="platform-overview-kpis">
              <QuotaCard label={t("organization.storeQuota")} used={activeStoreCount} limit={data.license.max_stores} />
              <QuotaCard label={t("organization.deviceQuota")} used={data.devices.filter((device) => device.status === "active").length} limit={data.license.max_devices} />
              <QuotaCard label={t("organization.registerQuota")} used={data.registers.filter((register) => register.is_active).length} limit={data.license.max_registers} />
              <div className="platform-status-card accent-blue">
                <h3>{t("organization.plan")}</h3>
                <strong>{data.license.plan_code ? t(`platform.planNames.${data.license.plan_code}`, { defaultValue: data.license.plan_code }) : "—"}</strong>
                <span>{t(`platform.licenseStates.${data.license.status}`, { defaultValue: data.license.status })}</span>
              </div>
            </div>
            {data.license.status === "none" && selectedStore?.role_code === "owner" && (
              <div className="mt-1">
                {!(localLicense?.state === "valid" && localLicense.cloudPlan) && (
                  <Field label={t("organization.cloudLicenseTokenLabel")} className="full">
                    <textarea
                      className="textarea mono"
                      value={cloudLicenseToken}
                      onChange={(event) => setCloudLicenseToken(event.target.value)}
                      placeholder={t("organization.cloudLicenseTokenPlaceholder")}
                    />
                    <small className="muted">{t("organization.cloudLicenseTokenHint")}</small>
                  </Field>
                )}
                <button className="btn primary mt-1" disabled={busy} onClick={() => void claimCloudLicense()}>
                  {busy ? t("common.loading") : t("organization.activateCloudLicense")}
                </button>
              </div>
            )}
          </div>

          <div className="grid-2">
            <section className="card">
              <div className="card-head">
                <h3>{t("organization.devices")}</h3>
              </div>
              {data.devices.length === 0 ? <div className="card-body"><EmptyState icon="server" title={t("organization.noDevices")} /></div> : (
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>{t("platform.device")}</th><th>{t("platform.terminal")}</th><th>{t("common.status")}</th><th>{t("common.actions")}</th></tr></thead>
                    <tbody>{data.devices.map((device) => (
                      <tr key={device.id}>
                        <td>{device.device_name}</td><td>{device.platform}</td>
                        <td><Badge tone={device.status === "active" ? "green" : "gray"}>{device.status}</Badge></td>
                        <td>{device.status === "active" && <button className="btn danger sm" disabled={busy} onClick={() => setPendingAction({ kind: "device", device })}>{t("organization.revoke")}</button>}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="card">
              <div className="card-head">
                <h3>{t("organization.registers")}</h3>
                <span className="spacer" />
                <span className="tiny muted">{t("organization.registersFromLocal")}</span>
              </div>
              {data.registers.length === 0 ? <div className="card-body"><EmptyState icon="pos" title={t("organization.noRegisters")} text={t("organization.registersFromLocal")} /></div> : (
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr>
                      <th>{t("organization.register")}</th>
                      <th>{t("organization.assignedDevice")}</th>
                      <th>{t("organization.assignedMember")}</th>
                      <th>{t("platform.sales30d")}</th>
                      <th>{t("platform.revenue30d")}</th>
                      <th>{t("platform.variance")}</th>
                      <th>{t("common.actions")}</th>
                    </tr></thead>
                    <tbody>{data.registers.map((register) => {
                      const summary = data.registerSummaries.find((item) => item.register_id === register.id);
                      return (
                        <tr key={register.id}>
                          <td><strong>{register.name}</strong><div className="tiny muted">{register.location || register.local_id}</div></td>
                          <td>{register.bound_device_name ?? "—"}</td>
                          <td>{register.bound_user_name ?? "—"}</td>
                          <td>{summary?.sales_count ?? 0}</td>
                          <td>{(summary?.sales_total ?? 0).toLocaleString()} {selectedStore?.main_currency}</td>
                          <td>{(summary?.variance_total ?? 0).toLocaleString()} {selectedStore?.main_currency}</td>
                          <td className="row-actions">
                            {register.bound_device_id ? (
                              <button className="btn ghost sm" disabled={busy} onClick={() => void unbindRegister(register)}>{t("organization.unbind")}</button>
                            ) : (
                              <RegisterBindingForm
                                register={register}
                                devices={data.devices.filter((device) => device.status === "active")}
                                members={data.members.filter((member) => member.status === "active")}
                                disabled={busy}
                                onBind={(deviceId, userId) => void bindRegister(register, deviceId, userId)}
                              />
                            )}
                          </td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="card">
            <div className="card-head">
              <h3>{t("organization.team")}</h3>
              <span className="spacer" />
              <button className="btn primary sm" onClick={() => { setInviteOpen(true); setInvitationCreated(null); }}>
                <FontAwesomeIcon icon={Icons.add} /> {t("organization.invite")}
              </button>
            </div>
            {data.members.length === 0 ? <div className="card-body"><EmptyState icon="users" title={t("organization.noMembers")} /></div> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t("organization.member")}</th><th>{t("settings.security.role")}</th><th>{t("common.status")}</th><th>{t("common.actions")}</th></tr></thead>
                  <tbody>{data.members.map((member) => {
                    const isOwner = member.role_code === "owner";
                    return (
                      <tr key={member.user_id}>
                        <td><strong>{member.full_name}</strong><div className="tiny muted">{member.email}</div></td>
                        <td>{isOwner ? t("settings.security.roleNames.owner") : (
                          <Select className="select" value={member.role_code} onChange={(e) => void changeMemberRole(member, e.target.value)}>
                            {INVITABLE_ROLES.map((role) => <option key={role} value={role}>{t(`settings.security.roleNames.${role}`, { defaultValue: role })}</option>)}
                          </Select>
                        )}</td>
                        <td><Badge tone={member.status === "active" ? "green" : "red"}>{member.status}</Badge></td>
                        <td>{!isOwner && (
                          <button
                            className={`btn ${member.status === "active" ? "danger" : "ghost"} sm`}
                            disabled={busy}
                            onClick={() => member.status === "active"
                              ? setPendingAction({ kind: "member", member })
                              : void changeMemberStatus(member)}
                          >{member.status === "active" ? t("organization.suspend") : t("organization.activate")}</button>
                        )}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head"><h3>{t("organization.invitations")}</h3></div>
            {data.invitations.length === 0 ? <div className="card-body"><EmptyState icon="users" title={t("organization.noInvitations")} /></div> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t("organization.member")}</th><th>{t("settings.security.role")}</th><th>{t("common.status")}</th><th>{t("platform.licenseExpiry")}</th><th>{t("common.actions")}</th></tr></thead>
                  <tbody>{data.invitations.map((invitation) => (
                    <tr key={invitation.id}>
                      <td>{invitation.email_or_phone}</td><td>{t(`settings.security.roleNames.${invitation.role_code}`, { defaultValue: invitation.role_code })}</td>
                      <td><Badge tone={invitation.status === "pending" ? "amber" : "gray"}>{invitation.status}</Badge></td>
                      <td>{new Date(invitation.expires_at).toLocaleDateString()}</td>
                      <td>{invitation.status === "pending" && <button className="btn ghost sm" disabled={busy} onClick={() => setPendingAction({ kind: "invitation", invitation })}>{t("organization.revoke")}</button>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {storeForm && (
        <Modal title={t("organization.addStore")} onClose={() => setStoreForm(null)}
          footer={<>
            <button className="btn ghost" onClick={() => setStoreForm(null)}>{t("common.cancel")}</button>
            <button className="btn primary" disabled={busy || !storeForm.name.trim() || duplicateStoreName} onClick={() => void createStore()}>
              <FontAwesomeIcon icon={Icons.save} /> {t("common.save")}
            </button>
          </>}
        >
          <div className="form-grid">
            <Field
              label={t("organization.establishmentName")}
              required
              error={duplicateStoreName ? t("organization.storeNameAlreadyUsed") : null}
            >
              <input className="input" value={storeForm.name} onChange={(e) => setStoreForm({ ...storeForm, name: e.target.value })} aria-invalid={duplicateStoreName} autoFocus />
            </Field>
            <Field label={t("organization.legalName")}><input className="input" value={storeForm.legal_name ?? ""} onChange={(e) => setStoreForm({ ...storeForm, legal_name: e.target.value })} /></Field>
            <Field label={t("wizard.address")}><input className="input" value={storeForm.address ?? ""} onChange={(e) => setStoreForm({ ...storeForm, address: e.target.value })} /></Field>
            <Field label={t("wizard.city")}><input className="input" value={storeForm.city ?? ""} onChange={(e) => setStoreForm({ ...storeForm, city: e.target.value })} /></Field>
            <Field label={t("wizard.country")}><input className="input" value={storeForm.country ?? ""} onChange={(e) => setStoreForm({ ...storeForm, country: e.target.value })} /></Field>
          </div>
          {data?.license.max_stores !== null && data?.license.max_stores !== undefined && (
            <p className="tiny muted mt-1">{t("organization.storeQuota")}: {activeStoreCount} / {data.license.max_stores}</p>
          )}
        </Modal>
      )}

      {inviteOpen && (
        <Modal title={t("organization.invite")} onClose={() => setInviteOpen(false)}
          footer={<>
            <button className="btn ghost" onClick={() => setInviteOpen(false)}>{t("common.cancel")}</button>
            <button className="btn primary" disabled={busy || !inviteContact.trim()} onClick={() => void createInvitation()}>
              <FontAwesomeIcon icon={Icons.add} /> {t("organization.createInvitation")}
            </button>
          </>}
        >
          <Field label={t("organization.inviteContact")} required>
            <input className="input" value={inviteContact} onChange={(e) => setInviteContact(e.target.value)} autoFocus />
          </Field>
          <Field label={t("settings.security.role")} className="mt-1">
            <Select className="select" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as (typeof INVITABLE_ROLES)[number])}>
              {INVITABLE_ROLES.map((role) => <option key={role} value={role}>{t(`settings.security.roleNames.${role}`, { defaultValue: role })}</option>)}
            </Select>
          </Field>
        </Modal>
      )}

      {invitationCreated && (
        <Modal title={t("organization.invitationCreated")} onClose={() => { setInvitationCreated(null); setInviteOpen(false); }}>
          <p>{t("organization.invitationTokenHint")}</p>
          <code className="mono" style={{ display: "block", overflowWrap: "anywhere", padding: 12, background: "var(--surface-2)", borderRadius: 8 }}>
            {invitationCreated.token}
          </code>
          <button className="btn ghost sm mt-1" onClick={() => {
            void navigator.clipboard.writeText(invitationCreated.token)
              .then(() => toastSuccess(t("organization.tokenCopied")))
              .catch((e: unknown) => toastError(platformErrorMessage(e, t("platform.connectionError"))));
          }}>{t("organization.copyToken")}</button>
        </Modal>
      )}

      {pendingAction && (
        <ConfirmDialog
          title={t(`organization.confirm.${pendingAction.kind}`)}
          message={pendingAction.kind === "device"
            ? t("organization.confirm.revokeDevice", { name: pendingAction.device.device_name })
            : pendingAction.kind === "member"
              ? t("organization.confirm.suspendMember", { name: pendingAction.member.full_name })
              : t("organization.confirm.revokeInvitation", { contact: pendingAction.invitation.email_or_phone })}
          danger
          onConfirm={() => void runAction()}
          onCancel={() => setPendingAction(null)}
        />
      )}
    </section>
  );
}

function QuotaCard(props: { label: string; used: number; limit?: number | null }) {
  const { t } = useTranslation();
  const limitLabel = props.limit === null || props.limit === undefined ? "∞" : String(props.limit);
  const full = props.limit !== null && props.limit !== undefined && props.used >= props.limit;
  return (
    <div className={`platform-status-card accent-${full ? "orange" : "green"}`}>
      <h3>{props.label}</h3>
      <strong>{props.used} / {limitLabel}</strong>
      <span>{t(full ? "organization.limitReached" : "organization.quotaHint")}</span>
    </div>
  );
}

function RegisterBindingForm(props: {
  register: RegisterDto;
  devices: DeviceDto[];
  members: MemberDto[];
  disabled: boolean;
  onBind: (deviceId: string, userId: string) => void;
}) {
  const { t } = useTranslation();
  const [deviceId, setDeviceId] = useState(props.devices[0]?.id ?? "");
  const [userId, setUserId] = useState(props.members[0]?.user_id ?? "");
  return (
    <div className="row wrap">
      <Select className="select" value={deviceId} disabled={props.disabled || props.devices.length === 0} onChange={(e) => setDeviceId(e.target.value)} aria-label={t("organization.assignedDevice")}>
        <option value="">{t("organization.chooseDevice")}</option>
        {props.devices.map((device) => <option key={device.id} value={device.id}>{device.device_name}</option>)}
      </Select>
      <Select className="select" value={userId} disabled={props.disabled || props.members.length === 0} onChange={(e) => setUserId(e.target.value)} aria-label={t("organization.assignedMember")}>
        <option value="">{t("organization.chooseMember")}</option>
        {props.members.map((member) => <option key={member.user_id} value={member.user_id}>{member.full_name}</option>)}
      </Select>
      <button className="btn ghost sm" disabled={props.disabled || !deviceId || !userId} onClick={() => props.onBind(deviceId, userId)}>
        {t("organization.bind")}
      </button>
    </div>
  );
}
