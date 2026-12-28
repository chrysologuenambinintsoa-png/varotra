export type Language = 'fr' | 'mg' | 'en';
export type ThemeMode = 'light' | 'dark';
export type PlanCode = 'SOLO' | 'COMMERCE' | 'PRO';
export type UserRole = 'client' | 'support' | 'manager' | 'admin';

export type AppRoute =
  | 'home'
  | 'discover'
  | 'features'
  | 'pricing'
  | 'downloads'
  | 'contact'
  | 'faq'
  | 'legal'
  | 'privacy'
  | 'cookies'
  | 'terms'
  | 'auth'
  | 'client'
  | 'admin'
  | 'portal';

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  phone?: string;
  company?: string;
  role: UserRole;
  status: 'active' | 'suspended';
  emailVerified?: boolean;
  twoFactorEnabled?: boolean;
  language?: Language;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanConfig {
  id: string;
  code: PlanCode;
  name: string;
  priceAr: number;
  billingPeriod: string;
  maxDevices: number;
  maxStores: number;
  isPopular?: boolean;
  active: boolean;
  order: number;
  descriptionFr?: string;
  descriptionMg?: string;
  descriptionEn?: string;
  updatedAt?: string;
}

export interface SoftwareRelease {
  id: string;
  platform: 'windows' | 'android';
  version: string;
  fileName: string;
  fileSize: string;
  releaseDate: string;
  downloadUrl: string;
  sha256?: string;
  notesFr?: string;
  notesMg?: string;
  notesEn?: string;
  isLatest?: boolean;
  active?: boolean;
}

export interface FaqItem {
  id: string;
  category?: string;
  questionFr: string;
  answerFr: string;
  questionMg?: string;
  answerMg?: string;
  questionEn?: string;
  answerEn?: string;
  order: number;
  active: boolean;
}

export interface SiteSettings {
  supportEmail: string;
  phone?: string;
  whatsappUrl?: string;
  facebookUrl?: string;
  address?: string;
  companyLegalName?: string;
  nif?: string;
  stat?: string;
  brevoConfigured?: boolean;
  announcementFr?: string;
  announcementMg?: string;
  announcementEn?: string;
}

export interface StoreEntry {
  name: string;
  address: string;
  phone: string;
}

export interface RequestHistoryEntry {
  status: string;
  note: string;
  actor: string;
  at: string;
}

export interface LicenseRequest {
  id?: string;
  trackingNumber: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName: string;
  ownerPhone?: string;
  planCode: PlanCode;
  priceAr?: number;
  businessName: string;
  activityType?: string;
  address?: string;
  nif?: string;
  stat?: string;
  requestedDevices?: number;
  deviceInfo?: string;
  stores?: StoreEntry[];
  paymentStatus: 'unpaid' | 'pending_verification' | 'verified' | 'rejected';
  paymentReference?: string;
  status: 'pending' | 'in_review' | 'approved' | 'rejected' | 'key_generated' | 'expired';
  adminComment?: string;
  rejectionReason?: string;
  generatedLicenseId?: string;
  acceptedTerms: boolean;
  history?: RequestHistoryEntry[];
  createdAt?: string;
  updatedAt?: string;
}

export interface LicenseRecord {
  id?: string;
  licenseKey: string;
  signature?: string;
  requestId?: string;
  trackingNumber?: string;
  ownerUid: string;
  ownerEmail: string;
  ownerName?: string;
  businessName?: string;
  planCode: PlanCode;
  maxDevices: number;
  maxStores: number;
  activeDevicesCount?: number;
  activeStoresCount?: number;
  status: 'active' | 'suspended' | 'revoked' | 'expired';
  activatedAt?: string;
  expiresAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface EstablishmentRecord {
  id?: string;
  externalStoreId: string;
  name: string;
  ownerUid?: string;
  ownerName?: string;
  address?: string;
  phone?: string;
  planCode?: string;
  licenseId?: string;
  licenseKey?: string;
  deviceCount?: number;
  lastSyncAt?: string;
  connectionStatus: 'online' | 'stale' | 'offline';
  licenseStatus: 'active' | 'suspended' | 'revoked' | 'expired' | 'unlinked';
}

export interface DeviceRecord {
  id?: string;
  installationId: string;
  deviceName: string;
  platform: 'windows' | 'android';
  appVersion?: string;
  ownerUid?: string;
  licenseId?: string;
  establishmentId?: string;
  establishmentName?: string;
  status: 'active' | 'deactivated' | 'blocked';
  activatedAt?: string;
  lastSeenAt?: string;
}

export interface AbuseIncident {
  id?: string;
  type: 'device_limit_exceeded' | 'store_limit_exceeded' | 'unauthorized_activation' | 'key_sharing';
  severity: 'warning' | 'high' | 'critical';
  licenseId?: string;
  licenseKey: string;
  ownerUid?: string;
  ownerName?: string;
  establishmentName?: string;
  allowedCount?: number;
  detectedCount?: number;
  details: string;
  status: 'open' | 'investigating' | 'resolved' | 'dismissed';
  resolutionNote?: string;
  detectedAt?: string;
  updatedAt?: string;
}

export interface ContactMessage {
  id?: string;
  fullName: string;
  email: string;
  subject: string;
  requestType: 'commercial' | 'technical' | 'license' | 'partnership' | 'other';
  message: string;
  attachmentName?: string;
  status: 'new' | 'in_progress' | 'replied' | 'closed';
  adminReply?: string;
  createdAt?: string;
}

export interface AuditLog {
  id?: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string;
  summary: string;
  createdAt?: string;
}

export interface EmailLog {
  id?: string;
  to: string;
  template: string;
  subject: string;
  deliveryMode: 'brevo' | 'queued_local';
  status: 'sent' | 'queued' | 'failed';
  errorMessage?: string;
  createdAt?: string;
}
