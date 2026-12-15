// Contrats des endpoints `/v1` consommés par CloudClient — miroir du contrat
// OpenAPI du serveur (varotra-server/src/openapi.rs, §21.3).
// Les champs sont en snake_case : sérialisation directe du serveur.

export interface RegisterBody {
  email: string;
  password: string;
  full_name: string;
  phone?: string;
}

export interface LoginBody {
  email: string;
  password: string;
}

export interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}

export interface LoginChallengeDto {
  challenge_id: string;
  challenge_token: string;
  expires_at: string;
  resend_after_seconds: number;
}

export interface UserDto {
  id: string;
  email: string;
  full_name: string;
  account_type: string;
  is_active: boolean;
}

export interface CreateStoreBody {
  name: string;
  legal_name?: string;
  shop_type?: string;
  address?: string;
  city?: string;
  region?: string;
  country?: string;
  phone?: string;
  email?: string;
  nif?: string;
  stat?: string;
  main_currency?: string;
  timezone?: string;
}

export interface StoreDto {
  id: string;
  store_code: string;
  name: string;
  main_currency: string;
  timezone: string;
  status: string;
  role_code?: string;
  created_at: string;
}

export interface LicenseStatusDto {
  status: string;
  plan_code?: string | null;
  issued_at?: string | null;
  activated_at?: string | null;
  expires_at?: string | null;
  grace_until?: string | null;
  max_devices?: number | null;
  max_registers?: number | null;
  max_stores?: number | null;
}

export interface CreateInvitationBody {
  email_or_phone: string;
  role_code: string;
  permission_overrides?: Record<string, "allow" | "deny">;
}

export interface InvitationDto {
  id: string;
  email_or_phone: string;
  role_code: string;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface InvitationCreatedDto {
  invitation: InvitationDto;
  /** Jeton brut, renvoyé une seule fois. */
  token: string;
}

export interface AcceptedInvitationDto {
  store_id: string;
  store_code: string;
  store_name: string;
  role_code: string;
}

export interface EnrollDeviceBody {
  store_id: string;
  platform: "windows" | "android" | "web";
  device_name: string;
  hardware_id: string;
  push_token?: string;
}

export interface DeviceRoleSnapshot {
  local_role_id: string;
  role_code: string;
  name: string;
  permissions: string[];
}

export interface CreatePairingCodeBody {
  device_name: string;
  role: DeviceRoleSnapshot;
}

export interface PairingCodeDto {
  id: string;
  code: string;
  device_name: string;
  store_id: string;
  role: DeviceRoleSnapshot;
  expires_at: string;
}

export interface PairDeviceBody {
  code: string;
  platform: "windows" | "android" | "web";
}

export interface PairDeviceStoreDto {
  id: string;
  store_code: string;
  name: string;
  main_currency: string;
  timezone: string;
}

export interface PairDeviceDto {
  device_id: string;
  device_token: string;
  device_name: string;
  platform: "windows" | "android" | "web";
  store: PairDeviceStoreDto;
  role: DeviceRoleSnapshot;
}

export interface DeviceProfileDto extends Omit<PairDeviceDto, "device_token" | "role"> {
  status: string;
  role: DeviceRoleSnapshot | null;
}

export interface UpdateDeviceBody {
  store_id: string;
  device_name: string;
  role: DeviceRoleSnapshot;
}

export interface DeviceDto {
  id: string;
  user_id: string;
  store_id: string;
  platform: string;
  device_name: string;
  role_id?: string | null;
  role_code?: string | null;
  role_name?: string | null;
  status: string;
  enrolled_at: string;
  last_seen_at?: string | null;
}

export interface MemberDto {
  user_id: string;
  email: string;
  full_name: string;
  role_code: string;
  effective_permissions: string[];
  permission_overrides: Record<string, "allow" | "deny">;
  status: string;
  created_at: string;
}

export interface UpdateMemberBody {
  role_code?: string;
  permission_overrides?: Record<string, "allow" | "deny">;
  status?: "active" | "suspended";
}

export interface AuditEntryDto {
  id: string;
  store_id?: string | null;
  actor_id?: string | null;
  device_id?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  detail: unknown;
  occurred_at: string;
}

export interface SyncPushBody {
  store_id: string;
  device_id: string;
  events: Array<{
    id: string;
    entity_type: string;
    entity_id: string;
    operation: string;
    payload: unknown;
    local_seq: number;
    row_version?: number;
    occurred_at: string;
  }>;
}

export interface OfflineCopyPullDto {
  events: Array<{
    id: string;
    entity_type: string;
    entity_id: string;
    operation: string;
    payload: Record<string, unknown>;
    row_version?: number | null;
    occurred_at: string;
    server_seq: number;
  }>;
  next_cursor: number;
  has_more: boolean;
  server_time: string;
}

export interface AdminStoreDto {
  id: string;
  store_code: string;
  name: string;
  owner_email: string;
  license_status?: string | null;
  plan_code?: string | null;
  expires_at?: string | null;
  devices: number;
  members: number;
  status: string;
  created_at: string;
}

export interface IssueLicenseBody {
  store_id: string;
  plan_code: string;
  expires_at?: string | null;
  max_devices?: number | null;
}

export interface AdminLicenseDto {
  id: string;
  store_id: string;
  plan_code: string;
  status: string;
  issued_at: string;
  activated_at?: string | null;
  expires_at?: string | null;
  grace_until?: string | null;
  max_devices?: number | null;
}

// ---------- Multi-caisses et consolidation (Phase 5, §E) ----------

export interface CreateRegisterBody {
  /** UUID local de la caisse (cash_registers.id côté client). */
  local_id: string;
  name: string;
  location?: string;
}

export interface RegisterDto {
  id: string;
  local_id: string;
  name: string;
  location?: string | null;
  is_active: boolean;
  bound_device_id?: string | null;
  bound_device_name?: string | null;
  bound_user_id?: string | null;
  bound_user_name?: string | null;
  created_at: string;
}

export interface RegisterSummaryDto {
  register_id: string;
  name: string;
  sales_count: number;
  /** Chiffre d'affaires synchronisé (mineures). */
  sales_total: number;
  cash_in: number;
  cash_out: number;
  sessions_opened: number;
  sessions_closed: number;
  /** Écarts de clôture cumulés (mineures) — historisés, jamais masqués (§E). */
  variance_total: number;
  last_activity?: string | null;
}

export interface StoreSummaryDto {
  store_id: string;
  store_code: string;
  store_name: string;
  period_days: number;
  revenue: number;
  sales_count: number;
  refunds: number;
  cash_in: number;
  cash_out: number;
  sessions_opened: number;
  sessions_closed: number;
  variance_total: number;
  sync_events_total: number;
  sync_conflicts_pending: number;
  devices_active: number;
  registers_active: number;
  last_sync_at?: string | null;
}

export interface OwnerStoresSummaryDto {
  generated_at: string;
  period_days: number;
  stores: StoreSummaryDto[];
  total_revenue: number;
  total_sales_count: number;
  total_conflicts: number;
}

// Comptabilité centrale (Phase 9) — champs snake_case comme servis par le serveur.
export interface AccountingPeriodDto {
  id: string;
  store_id: string;
  period_month: string;
  status: string;
  snapshot: Record<string, unknown>;
  closed_by?: string | null;
  closed_at?: string | null;
  reconciled_by?: string | null;
  reconciled_at?: string | null;
  reconcile_note?: string | null;
}

export interface MonthConsolidationDto {
  month: string;
  sales_count: number;
  revenue: number;
  refunds: number;
  cash_in: number;
  cash_out: number;
  variance_total: number;
  events_count: number;
}

export interface StoreConsolidationDto {
  store_id: string;
  store_code: string;
  store_name: string;
  generated_at: string;
  months: MonthConsolidationDto[];
}

export interface PushTokenResultDto {
  device_id: string;
  registered: boolean;
}

export interface OutboxRowDto {
  id: string;
  device_id: string;
  kind: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  status: "pending" | "sent" | "failed";
  attempts: number;
  last_error?: string | null;
  created_at?: string | null;
  sent_at?: string | null;
}

export interface ConsolidatedComptaDto {
  generated_at: string;
  months_count: number;
  stores: StoreConsolidationDto[];
  totals: MonthConsolidationDto[];
}

/** Signature des endpoints exposés par `CloudClient.api`. */
export interface CloudEndpoints {
  register(body: RegisterBody): Promise<TokenPair & { user: UserDto }>;
  login(body: LoginBody): Promise<LoginChallengeDto>;
  resendTwoFactor(body: { challenge_id: string; challenge_token: string }): Promise<LoginChallengeDto>;
  verifyTwoFactor(body: { challenge_id: string; challenge_token: string; code: string }): Promise<TokenPair>;
  refresh(body: { refresh_token: string }): Promise<TokenPair>;
  logout(): Promise<void>;
  me(): Promise<UserDto>;
  createStore(body: CreateStoreBody): Promise<StoreDto>;
  listStores(): Promise<StoreDto[]>;
  licenseStatus(storeId: string): Promise<LicenseStatusDto>;
  activateLicense(storeId: string): Promise<LicenseStatusDto>;
  createInvitation(storeId: string, body: CreateInvitationBody): Promise<InvitationCreatedDto>;
  listInvitations(storeId: string): Promise<InvitationDto[]>;
  myInvitations(): Promise<InvitationDto[]>;
  acceptInvitation(token: string): Promise<AcceptedInvitationDto>;
  revokeInvitation(id: string): Promise<void>;
  enrollDevice(body: EnrollDeviceBody): Promise<DeviceDto>;
  createPairingCode(storeId: string, body: CreatePairingCodeBody): Promise<PairingCodeDto>;
  pairDevice(body: PairDeviceBody): Promise<PairDeviceDto>;
  listDevices(storeId: string): Promise<DeviceDto[]>;
  updateDevice(id: string, body: UpdateDeviceBody): Promise<DeviceDto>;
  deviceProfile(): Promise<DeviceProfileDto>;
  revokeDevice(id: string): Promise<void>;
  deviceHeartbeat(id: string): Promise<void>;
  listMembers(storeId: string): Promise<MemberDto[]>;
  updateMember(storeId: string, userId: string, body: UpdateMemberBody): Promise<{ user_id: string; role_code: string; status: string; effective_permissions: string[] }>;
  storeAudit(storeId: string, limit?: number): Promise<AuditEntryDto[]>;
  syncConflicts(storeId: string): Promise<{ conflicts: unknown[]; count: number }>;
  syncPush(body: SyncPushBody): Promise<{ acks: Array<{ event_id: string; verdict: string; detail?: string }>; server_time: string }>;
  syncPull(storeId: string, deviceId: string, since: number, limit?: number): Promise<{
    events: Array<{
      id: string;
      entity_type: string;
      entity_id: string;
      operation: string;
      payload: unknown;
      row_version?: number;
      occurred_at: string;
      server_seq: number;
    }>;
    next_cursor: number;
    has_more: boolean;
    server_time: string;
  }>;
  offlineCopyPull(storeId: string, since: number, limit?: number): Promise<OfflineCopyPullDto>;
  syncAck(body: { store_id: string; device_id: string; event_ids: string[] }): Promise<void>;
  syncResolveConflicts(
    storeId: string,
    body: { entity_type: string; entity_id: string; choice: "server" | "local" },
  ): Promise<void>;
  createRegister(storeId: string, body: CreateRegisterBody): Promise<RegisterDto>;
  listRegisters(storeId: string): Promise<RegisterDto[]>;
  bindRegister(storeId: string, registerId: string, body: { device_id: string; user_id: string }): Promise<{ register_id: string; device_id: string; user_id: string; status: string }>;
  unbindRegister(storeId: string, registerId: string): Promise<void>;
  registersSummary(storeId: string, days?: number): Promise<RegisterSummaryDto[]>;
  storeSummary(storeId: string, days?: number): Promise<StoreSummaryDto>;
  ownerStoresSummary(days?: number): Promise<OwnerStoresSummaryDto>;
  comptaPeriods(storeId: string): Promise<AccountingPeriodDto[]>;
  comptaClosePeriod(storeId: string, month: string): Promise<AccountingPeriodDto>;
  comptaReopenPeriod(storeId: string, month: string): Promise<{ period_month: string; status: string }>;
  comptaReconcilePeriod(storeId: string, month: string, note: string | null): Promise<AccountingPeriodDto>;
  comptaConsolidation(storeId: string, months?: number): Promise<StoreConsolidationDto>;
  comptaConsolidated(months?: number): Promise<ConsolidatedComptaDto>;
  registerPushToken(deviceId: string, token: string): Promise<PushTokenResultDto>;
  revokePushToken(deviceId: string): Promise<PushTokenResultDto>;
  storePushOutbox(storeId: string, status?: string, limit?: number): Promise<OutboxRowDto[]>;
  adminStores(): Promise<AdminStoreDto[]>;
  issueLicense(body: IssueLicenseBody): Promise<AdminLicenseDto>;
  renewLicense(id: string, body: { expires_at: string; max_devices?: number }): Promise<AdminLicenseDto>;
  suspendLicense(id: string, body: { reason?: string }): Promise<AdminLicenseDto>;
  reactivateLicense(id: string): Promise<AdminLicenseDto>;
  adminAudit(limit?: number): Promise<AuditEntryDto[]>;
}
