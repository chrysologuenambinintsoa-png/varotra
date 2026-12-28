import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  DEFAULT_FAQS,
  DEFAULT_PLANS,
  DEFAULT_RELEASES,
  DEFAULT_SITE_SETTINGS,
} from './constants';
import type {
  AbuseIncident,
  AuditLog,
  ContactMessage,
  DeviceRecord,
  EmailLog,
  EstablishmentRecord,
  FaqItem,
  LicenseRecord,
  LicenseRequest,
  PlanConfig,
  SiteSettings,
  SoftwareRelease,
  UserProfile,
} from '../types/varotra';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

export function isAdminEmail(email?: string | null, emailVerified?: boolean | null): boolean {
  return Boolean(emailVerified && email && email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL);
}

// ── Users ──
export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    return snap.exists() ? (snap.data() as UserProfile) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function checkIsAdminInDb(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function upsertUserProfile(profile: UserProfile): Promise<void> {
  const path = `users/${profile.uid}`;
  try {
    const existingSnap = await getDoc(doc(db, 'users', profile.uid));
    const now = new Date().toISOString();
    if (!existingSnap.exists()) {
      await setDoc(doc(db, 'users', profile.uid), {
        uid: profile.uid,
        fullName: profile.fullName.slice(0, 120),
        email: profile.email.slice(0, 160),
        phone: (profile.phone || '').slice(0, 40),
        company: (profile.company || '').slice(0, 120),
        role: profile.role || 'client',
        status: 'active',
        emailVerified: Boolean(profile.emailVerified),
        twoFactorEnabled: Boolean(profile.twoFactorEnabled),
        language: profile.language || 'fr',
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await updateDoc(doc(db, 'users', profile.uid), {
        fullName: profile.fullName.slice(0, 120),
        phone: (profile.phone || '').slice(0, 40),
        company: (profile.company || '').slice(0, 120),
        twoFactorEnabled: Boolean(profile.twoFactorEnabled),
        language: profile.language || 'fr',
        updatedAt: now,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateUserAdmin(uid: string, patch: Partial<UserProfile>): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), { ...patch, updatedAt: new Date().toISOString() });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function listAllUsers(): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

// ── Public Catalog (Plans, Releases, FAQs, Settings) ──
export async function fetchPlans(): Promise<PlanConfig[]> {
  try {
    const snap = await getDocs(query(collection(db, 'plans'), limit(20)));
    if (snap.empty) return DEFAULT_PLANS;
    const items = snap.docs.map((d) => d.data() as PlanConfig);
    return items.sort((a, b) => (a.order || 0) - (b.order || 0));
  } catch {
    return DEFAULT_PLANS;
  }
}

export async function savePlan(plan: PlanConfig): Promise<void> {
  const path = `plans/${plan.id}`;
  try {
    await setDoc(doc(db, 'plans', plan.id), { ...plan, updatedAt: new Date().toISOString() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchReleases(): Promise<SoftwareRelease[]> {
  try {
    const snap = await getDocs(query(collection(db, 'releases'), limit(30)));
    if (snap.empty) return DEFAULT_RELEASES;
    return snap.docs.map((d) => d.data() as SoftwareRelease);
  } catch {
    return DEFAULT_RELEASES;
  }
}

export async function saveRelease(release: SoftwareRelease): Promise<void> {
  const path = `releases/${release.id}`;
  try {
    await setDoc(doc(db, 'releases', release.id), { ...release, updatedAt: new Date().toISOString() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchFaqs(): Promise<FaqItem[]> {
  try {
    const snap = await getDocs(query(collection(db, 'faqs'), limit(50)));
    if (snap.empty) return DEFAULT_FAQS;
    return snap.docs
      .map((d) => d.data() as FaqItem)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  } catch {
    return DEFAULT_FAQS;
  }
}

export async function saveFaq(faq: FaqItem): Promise<void> {
  const path = `faqs/${faq.id}`;
  try {
    await setDoc(doc(db, 'faqs', faq.id), { ...faq, updatedAt: new Date().toISOString() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeFaq(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'faqs', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `faqs/${id}`);
  }
}

export async function fetchSiteSettings(): Promise<SiteSettings> {
  try {
    const snap = await getDoc(doc(db, 'siteSettings', 'general'));
    if (!snap.exists()) return DEFAULT_SITE_SETTINGS;
    return { ...DEFAULT_SITE_SETTINGS, ...(snap.data() as SiteSettings) };
  } catch {
    return DEFAULT_SITE_SETTINGS;
  }
}

export async function saveSiteSettings(settings: SiteSettings): Promise<void> {
  try {
    await setDoc(doc(db, 'siteSettings', 'general'), {
      ...settings,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'siteSettings/general');
  }
}

// ── License Requests ──
export async function createLicenseRequest(req: LicenseRequest): Promise<string> {
  const id = makeSafeId('REQ');
  const path = `licenseRequests/${id}`;
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'licenseRequests', id), {
      ...req,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function listUserLicenseRequests(uid: string): Promise<LicenseRequest[]> {
  try {
    const q = query(
      collection(db, 'licenseRequests'),
      where('ownerUid', '==', uid),
      limit(50),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as LicenseRequest) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'licenseRequests');
  }
}

export async function listAllLicenseRequests(): Promise<LicenseRequest[]> {
  try {
    const q = query(collection(db, 'licenseRequests'), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as LicenseRequest) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'licenseRequests');
  }
}

export async function updateLicenseRequest(id: string, patch: Partial<LicenseRequest>): Promise<void> {
  try {
    await updateDoc(doc(db, 'licenseRequests', id), {
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `licenseRequests/${id}`);
  }
}

// ── Licenses ──
export async function createLicense(license: LicenseRecord): Promise<string> {
  const id = makeSafeId('LIC');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'licenses', id), {
      ...license,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `licenses/${id}`);
  }
}

export async function listUserLicenses(uid: string): Promise<LicenseRecord[]> {
  try {
    const q = query(collection(db, 'licenses'), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as LicenseRecord) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'licenses');
  }
}

export async function listAllLicenses(): Promise<LicenseRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'licenses'), limit(150)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as LicenseRecord) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'licenses');
  }
}

export async function updateLicense(id: string, patch: Partial<LicenseRecord>): Promise<void> {
  try {
    await updateDoc(doc(db, 'licenses', id), {
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `licenses/${id}`);
  }
}

// ── Establishments ──
export async function listUserEstablishments(uid: string): Promise<EstablishmentRecord[]> {
  try {
    const q = query(collection(db, 'establishments'), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as EstablishmentRecord) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'establishments');
  }
}

export async function listAllEstablishments(): Promise<EstablishmentRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'establishments'), limit(150)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as EstablishmentRecord) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'establishments');
  }
}

export async function upsertEstablishment(est: EstablishmentRecord): Promise<string> {
  const id = est.id || est.externalStoreId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  try {
    await setDoc(doc(db, 'establishments', id), {
      ...est,
      updatedAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `establishments/${id}`);
  }
}

// ── Devices ──
export async function listUserDevices(uid: string): Promise<DeviceRecord[]> {
  try {
    const q = query(collection(db, 'devices'), where('ownerUid', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as DeviceRecord) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'devices');
  }
}

export async function listAllDevices(): Promise<DeviceRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'devices'), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as DeviceRecord) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'devices');
  }
}

export async function saveDevice(device: DeviceRecord): Promise<string> {
  const id = device.id || makeSafeId('DEV');
  try {
    await setDoc(doc(db, 'devices', id), { ...device });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `devices/${id}`);
  }
}

export async function updateDevice(id: string, patch: Partial<DeviceRecord>): Promise<void> {
  try {
    await updateDoc(doc(db, 'devices', id), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `devices/${id}`);
  }
}

// ── Abuse Incidents ──
export async function listAbuseIncidents(): Promise<AbuseIncident[]> {
  try {
    const snap = await getDocs(query(collection(db, 'abuseIncidents'), limit(150)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as AbuseIncident) }))
      .sort((a, b) => (b.detectedAt || '').localeCompare(a.detectedAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'abuseIncidents');
  }
}

export async function createAbuseIncident(incident: AbuseIncident): Promise<string> {
  const id = makeSafeId('INC');
  try {
    await setDoc(doc(db, 'abuseIncidents', id), {
      ...incident,
      detectedAt: incident.detectedAt || new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `abuseIncidents/${id}`);
  }
}

export async function updateAbuseIncident(id: string, patch: Partial<AbuseIncident>): Promise<void> {
  try {
    await updateDoc(doc(db, 'abuseIncidents', id), {
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `abuseIncidents/${id}`);
  }
}

// ── Contact Messages ──
export async function submitContactMessage(msg: Omit<ContactMessage, 'id' | 'status' | 'createdAt'>): Promise<string> {
  const id = makeSafeId('MSG');
  try {
    await setDoc(doc(db, 'contactMessages', id), {
      ...msg,
      status: 'new',
      createdAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `contactMessages/${id}`);
  }
}

export async function listContactMessages(): Promise<ContactMessage[]> {
  try {
    const snap = await getDocs(query(collection(db, 'contactMessages'), limit(100)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as ContactMessage) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contactMessages');
  }
}

export async function updateContactMessage(id: string, patch: Partial<ContactMessage>): Promise<void> {
  try {
    await updateDoc(doc(db, 'contactMessages', id), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contactMessages/${id}`);
  }
}

// ── Audit Logs & Email Logs ──
export async function logAudit(entry: Omit<AuditLog, 'id' | 'createdAt'>): Promise<void> {
  const id = makeSafeId('AUD');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      ...entry,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Non-blocking audit failure
  }
}

export async function listAuditLogs(): Promise<AuditLog[]> {
  try {
    const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as AuditLog) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'auditLogs');
  }
}

export async function logEmail(entry: Omit<EmailLog, 'id' | 'createdAt'>): Promise<void> {
  const id = makeSafeId('EML');
  try {
    await setDoc(doc(db, 'emailLogs', id), {
      ...entry,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Non-blocking email log failure
  }
}

export async function listEmailLogs(): Promise<EmailLog[]> {
  try {
    const snap = await getDocs(query(collection(db, 'emailLogs'), limit(80)));
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as EmailLog) }))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'emailLogs');
  }
}

// ── Explicit Admin Catalog Bootstrap (runs only on admin click, never on mount!) ──
export async function seedDefaultCatalogIfEmpty(): Promise<void> {
  for (const plan of DEFAULT_PLANS) {
    await savePlan(plan);
  }
  for (const rel of DEFAULT_RELEASES) {
    await saveRelease(rel);
  }
  for (const faq of DEFAULT_FAQS) {
    await saveFaq(faq);
  }
  await saveSiteSettings(DEFAULT_SITE_SETTINGS);
}

// ── Helper: trigger transactional email via Express API & log ──
export async function sendTransactionalEmail(payload: {
  to: string;
  template: string;
  subject: string;
  title: string;
  bodyLines: string[];
  highlightCode?: string;
}, isAdminActor = false): Promise<{ deliveryMode: 'brevo' | 'queued_local'; status: 'sent' | 'queued' | 'failed' }> {
  try {
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    const deliveryMode = data.deliveryMode === 'brevo' ? 'brevo' : 'queued_local';
    const status = data.status === 'sent' ? 'sent' : data.status === 'failed' ? 'failed' : 'queued';
    if (isAdminActor) {
      await logEmail({
        to: payload.to,
        template: payload.template,
        subject: payload.subject,
        deliveryMode,
        status,
        errorMessage: data.errorMessage,
      });
    }
    return { deliveryMode, status };
  } catch {
    return { deliveryMode: 'queued_local', status: 'failed' };
  }
}

// Unused import guards for strict linting
void addDoc;
void orderBy;
