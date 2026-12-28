import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import express, { type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';

const deployEnvDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'deploy');
const externallyConfiguredKeys = new Set(Object.keys(process.env));
dotenv.config({ path: path.join(deployEnvDir, '.env') });
if (process.env['NODE_ENV'] !== 'production') {
  const devEnvPath = path.join(deployEnvDir, '.env.development.local');
  if (fs.existsSync(devEnvPath)) {
    const devOverrides = dotenv.parse(fs.readFileSync(devEnvPath));
    for (const [key, value] of Object.entries(devOverrides)) {
      if (!externallyConfiguredKeys.has(key)) process.env[key] = value;
    }
  }
}

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

// Ephemeral fallback secrets (never hardcoded literals)
const LICENSE_SECRET = process.env['LICENSE_SIGNING_SECRET'] || crypto.randomBytes(32).toString('hex');
const OTP_SECRET = process.env['OTP_SIGNING_SECRET'] || crypto.randomBytes(32).toString('hex');
const BREVO_API_KEY = process.env['BREVO_API_KEY'] || '';
const BREVO_SENDER_EMAIL = process.env['BREVO_SENDER_EMAIL'] || 'contact@varotra.site';
const BREVO_SENDER_NAME = process.env['BREVO_SENDER_NAME'] || 'Varotra';
const CLOUD_SYNC_API_KEY = process.env['CLOUD_SYNC_API_KEY'] || '';

const app = express();
app.set('trust proxy', 1);
const jsonBodyParser = express.json({ limit: '1mb' });
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === '/v1' || req.path.startsWith('/v1/')) {
    return next();
  }
  jsonBodyParser(req, res, next);
});

// Baseline security headers (omitting X-Frame-Options for embedded iframe preview)
app.use((_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});

// Rate limiters
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Veuillez réessayer dans quelques minutes.' },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Limite de requêtes atteinte. Veuillez patienter.' },
});

app.use('/api/auth', authLimiter);
app.use('/api/email', apiLimiter);
app.use('/api/v1', apiLimiter);

// ──────────────────────────────────────────────────────────────
// Cryptographic Helpers
// ──────────────────────────────────────────────────────────────
const OTP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateNineCharCode(): string {
  const chars: string[] = [];
  for (let i = 0; i < 9; i++) {
    chars.push(OTP_ALPHABET[crypto.randomInt(0, OTP_ALPHABET.length)]);
  }
  return `${chars.slice(0, 3).join('')}-${chars.slice(3, 6).join('')}-${chars.slice(6, 9).join('')}`;
}

function hashOtp(email: string, code: string): string {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${email.toLowerCase().trim()}:${code.toUpperCase().trim()}`)
    .digest('hex');
}

function generateLicenseKey(planCode: string): { licenseKey: string; signature: string } {
  const prefix = planCode === 'PRO' ? 'PRO' : planCode === 'COMMERCE' ? 'COM' : 'SOL';
  const block = () => {
    let out = '';
    for (let i = 0; i < 4; i++) {
      out += OTP_ALPHABET[crypto.randomInt(0, OTP_ALPHABET.length)];
    }
    return out;
  };
  const licenseKey = `VRT-${prefix}-${block()}-${block()}-${block()}`;
  const signature = crypto
    .createHmac('sha256', LICENSE_SECRET)
    .update(licenseKey)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
  return { licenseKey, signature };
}

function verifyLicenseSignature(licenseKey: string, signature: string): boolean {
  const expected = crypto
    .createHmac('sha256', LICENSE_SECRET)
    .update(licenseKey)
    .digest('hex')
    .slice(0, 32)
    .toUpperCase();
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.toUpperCase(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ──────────────────────────────────────────────────────────────
// In-Memory 2FA Store (5 min TTL, single-use, attempt limiting)
// ──────────────────────────────────────────────────────────────
interface OtpRecord {
  hash: string;
  purpose: string;
  expiresAt: number;
  lastSentAt: number;
  attempts: number;
  used: boolean;
}

const otpStore = new Map<string, OtpRecord>();
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function cleanupExpiredOtps() {
  const now = Date.now();
  for (const [k, v] of otpStore.entries()) {
    if (now > v.expiresAt + 60_000 || v.used) {
      otpStore.delete(k);
    }
  }
}

setInterval(cleanupExpiredOtps, 60_000).unref();

// ──────────────────────────────────────────────────────────────
// Transactional Email Engine (Brevo + Branded HTML templates)
// ──────────────────────────────────────────────────────────────
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderVarotraEmailHtml(title: string, bodyLines: string[], highlightCode?: string, footerNote?: string): string {
  const safeTitle = escapeHtml(title);
  const safeLines = bodyLines.map((line) => `<p style="margin:0 0 12px;color:#334155;font-size:15px;line-height:1.6;">${escapeHtml(line)}</p>`).join('');
  const codeCharacters = (highlightCode || '').replace(/[^A-Z0-9]/gi, '').slice(0, 9).split('');
  const codeBlock = highlightCode
    ? codeCharacters.length === 6 || codeCharacters.length === 9
      ? `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:24px auto;border-collapse:separate;border-spacing:4px 0;">
           <tr>${codeCharacters.map((character, index) => `<td width="52" height="58" align="center" valign="middle" class="otp-cell" style="width:52px;height:58px;background:#F7F9FC;border:1px solid #D8DEE8;border-radius:10px;font-family:'Courier New',monospace;font-size:24px;font-weight:700;color:#0B1F3A;animation:otpIn .45s ease-out ${index * 0.07}s both;">${escapeHtml(character)}</td>`).join('<td width="5" style="width:5px;font-size:1px;">&nbsp;</td>')}</tr>
         </table>
         <p style="margin:14px 0 0;color:#64748B;font-size:12px;line-height:1.5;text-align:center;">Vous pouvez sélectionner et copier le code ci-dessus.</p>`
      : `<div style="margin:24px 0;padding:18px;background:#F7F9FC;border:1px solid #D8DEE8;border-radius:10px;text-align:center;">
           <div style="font-family:'Courier New',monospace;font-size:26px;font-weight:700;letter-spacing:3px;color:#0B1F3A;">${escapeHtml(highlightCode)}</div>
         </div>`
    : '';
  const safeFooter = escapeHtml(footerNote || `© ${new Date().getFullYear()} Varotra — contact@varotra.site`);
  return `<!doctype html>
<html lang="fr">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>@keyframes otpIn{from{opacity:0;transform:translateY(5px)}to{opacity:1;transform:translateY(0)}}.otp-cell{animation:otpIn .45s ease-out both}</style>
  </head>
  <body style="margin:0;padding:0;background:#FFFFFF;font-family:Arial,Helvetica,sans-serif;color:#1F2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#FFFFFF;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#F0F3F8;border:1px solid #E3E7EF;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px 22px;border-bottom:1px solid #DDE3EC;background:#FFFFFF;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:700;color:#0B1F3A;">VAROTRA</td>
                    <td align="right"><span style="display:inline-block;width:10px;height:10px;background:#EA580C;border-radius:3px;"></span></td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 32px 36px;background:#F0F3F8;">
                <h1 style="margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:26px;line-height:34px;color:#0B1F3A;">${safeTitle}</h1>
                ${safeLines}
                ${codeBlock}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px;background:#FFFFFF;border-top:1px solid #DDE3EC;">
                <p style="margin:0;color:#64748B;font-size:12px;line-height:1.5;text-align:center;">${safeFooter}<br>Ne communiquez jamais vos codes ou informations confidentielles.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function sendEmailViaBrevo(params: {
  to: string;
  subject: string;
  title: string;
  bodyLines: string[];
  highlightCode?: string;
}): Promise<{ deliveryMode: 'brevo' | 'queued_local'; status: 'sent' | 'queued' | 'failed'; errorMessage?: string }> {
  const htmlContent = renderVarotraEmailHtml(params.title, params.bodyLines, params.highlightCode);

  if (!BREVO_API_KEY) {
    return {
      deliveryMode: 'queued_local',
      status: 'queued',
      errorMessage: 'BREVO_API_KEY non configuré dans les variables d’environnement.',
    };
  }

  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': BREVO_API_KEY,
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: BREVO_SENDER_EMAIL, name: BREVO_SENDER_NAME },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      return {
        deliveryMode: 'brevo',
        status: 'failed',
        errorMessage: `Brevo HTTP ${response.status}: ${text.slice(0, 240)}`,
      };
    }

    return { deliveryMode: 'brevo', status: 'sent' };
  } catch (err) {
    return {
      deliveryMode: 'brevo',
      status: 'failed',
      errorMessage: err instanceof Error ? err.message.slice(0, 240) : 'Erreur réseau Brevo',
    };
  }
}

// ──────────────────────────────────────────────────────────────
// API Routes
// ──────────────────────────────────────────────────────────────

app.get('/api/v1/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: 'varotra-portal-api',
    emailConfigured: Boolean(BREVO_API_KEY),
    syncKeyRequired: Boolean(CLOUD_SYNC_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

// 1. Request 2FA verification code (XXX-XXX-XXX, 5-min TTL)
const RequestOtpSchema = z.object({
  email: z.string().email().max(160),
  purpose: z.enum(['register', 'login', 'reset_password', 'verify_email']).default('login'),
  lang: z.enum(['fr', 'mg', 'en']).default('fr'),
});

app.post('/api/auth/2fa/request', async (req: Request, res: Response) => {
  const parsed = RequestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Adresse e-mail invalide.' });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const { purpose, lang } = parsed.data;
  const now = Date.now();
  const existing = otpStore.get(email);

  if (existing && !existing.used && now - existing.lastSentAt < OTP_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
    res.status(429).json({
      error: `Veuillez patienter ${waitSec}s avant de demander un nouveau code.`,
      retryAfterSeconds: waitSec,
    });
    return;
  }

  const code = generateNineCharCode();
  otpStore.set(email, {
    hash: hashOtp(email, code),
    purpose,
    expiresAt: now + OTP_TTL_MS,
    lastSentAt: now,
    attempts: 0,
    used: false,
  });

  const subjects = {
    fr: 'Votre code de vérification Varotra',
    mg: 'Kaody fanamarinana Varotra ho anao',
    en: 'Your Varotra verification code',
  };

  const bodies = {
    fr: [
      'Voici votre code de vérification unique à 9 caractères.',
      'Il expire automatiquement dans 5 minutes et ne peut être utilisé qu’une seule fois.',
      'Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.',
    ],
    mg: [
      'Ity ny kaody fanamarinana tokana misy litera sy tarehimarika 9.',
      'Lany daty afaka 5 minitra izy io ary indray mandeha ihany no azo ampiasaina.',
      'Raha tsy ianao no nangataka ity kaody ity dia aza raharahaina ity hafatra ity.',
    ],
    en: [
      'Here is your single-use 9-character verification code.',
      'It expires automatically in 5 minutes and can only be used once.',
      'If you did not request this code, please ignore this email.',
    ],
  };

  const mailResult = await sendEmailViaBrevo({
    to: email,
    subject: subjects[lang],
    title: subjects[lang],
    bodyLines: bodies[lang],
    highlightCode: code,
  });

  // Never expose plaintext OTP when real Brevo SMTP is active; in preview without BREVO_API_KEY, return previewNotice so user can test
  res.json({
    ok: true,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    cooldownSeconds: Math.floor(OTP_COOLDOWN_MS / 1000),
    deliveryMode: mailResult.deliveryMode,
    emailStatus: mailResult.status,
    ...(mailResult.deliveryMode === 'queued_local' && !isProduction
      ? { previewCode: code }
      : {}),
  });
});

// 2. Verify 2FA code (strict single-use + attempt limiting + timingSafeEqual)
const VerifyOtpSchema = z.object({
  email: z.string().email().max(160),
  code: z.string().min(9).max(15),
});

app.post('/api/auth/2fa/verify', (req: Request, res: Response) => {
  const parsed = VerifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Format de code invalide (attendu : XXX-XXX-XXX).' });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const rawCode = parsed.data.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (rawCode.length !== 9) {
    res.status(400).json({ error: 'Le code doit contenir exactement 9 caractères alphanumériques.' });
    return;
  }
  const normalizedCode = `${rawCode.slice(0, 3)}-${rawCode.slice(3, 6)}-${rawCode.slice(6, 9)}`;

  const record = otpStore.get(email);
  if (!record || record.used) {
    res.status(400).json({ error: 'Aucun code actif pour cette adresse. Demandez un nouveau code.' });
    return;
  }

  if (Date.now() > record.expiresAt) {
    otpStore.delete(email);
    res.status(400).json({ error: 'Ce code a expiré (validité de 5 minutes dépassée).' });
    return;
  }

  if (record.attempts >= OTP_MAX_ATTEMPTS) {
    otpStore.delete(email);
    res.status(429).json({ error: 'Nombre maximal de tentatives atteint. Demandez un nouveau code.' });
    return;
  }

  record.attempts += 1;
  const candidate = Buffer.from(hashOtp(email, normalizedCode), 'utf8');
  const expected = Buffer.from(record.hash, 'utf8');
  const valid = candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);

  if (!valid) {
    const remaining = Math.max(0, OTP_MAX_ATTEMPTS - record.attempts);
    res.status(401).json({
      error: `Code incorrect. ${remaining} tentative(s) restante(s).`,
      attemptsRemaining: remaining,
    });
    return;
  }

  record.used = true;
  otpStore.delete(email);

  const verificationToken = crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`verified:${email}:${Date.now()}`)
    .digest('hex')
    .slice(0, 32);

  res.json({
    ok: true,
    verified: true,
    verificationToken,
  });
});

// 3. Cryptographically secure license key generation
const GenerateLicenseSchema = z.object({
  planCode: z.enum(['SOLO', 'COMMERCE', 'PRO']),
  requestId: z.string().min(1).max(128).optional(),
});

app.post('/api/licenses/generate', (req: Request, res: Response) => {
  const parsed = GenerateLicenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres de génération invalides.' });
    return;
  }
  const { licenseKey, signature } = generateLicenseKey(parsed.data.planCode);
  const activatedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  res.json({
    ok: true,
    licenseKey,
    signature,
    activatedAt,
    expiresAt,
  });
});

// 4. Transactional Email dispatch endpoint (Brevo-ready)
const SendEmailSchema = z.object({
  to: z.string().email().max(160),
  template: z.enum([
    'register_confirm',
    'two_factor',
    'license_request_client',
    'license_request_admin',
    'license_approved',
    'license_rejected',
    'license_generated',
    'license_expiring',
    'license_expired',
    'abuse_alert',
    'password_reset',
    'support_reply',
    'contact_ack',
  ]),
  subject: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  bodyLines: z.array(z.string().max(800)).min(1).max(10),
  highlightCode: z.string().max(80).optional(),
});

app.post('/api/email/send', async (req: Request, res: Response) => {
  const parsed = SendEmailSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Payload e-mail invalide.' });
    return;
  }
  const result = await sendEmailViaBrevo({
    to: parsed.data.to,
    subject: parsed.data.subject,
    title: parsed.data.title,
    bodyLines: parsed.data.bodyLines,
    highlightCode: parsed.data.highlightCode,
  });
  res.json({ ok: true, ...result, template: parsed.data.template });
});

// 5. Varotra Cloud Sync & Device Verification Contract
function requireSyncKey(req: Request, res: Response, next: NextFunction) {
  if (!CLOUD_SYNC_API_KEY) {
    next();
    return;
  }
  const provided = String(req.headers['x-varotra-sync-key'] || '');
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(CLOUD_SYNC_API_KEY, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Clé de synchronisation invalide.' });
    return;
  }
  next();
}

const VerifyLicenseSchema = z.object({
  licenseKey: z.string().min(10).max(64),
  signature: z.string().max(128).optional(),
  installationId: z.string().min(4).max(128),
  externalStoreId: z.string().min(2).max(128),
  platform: z.enum(['windows', 'android']),
  appVersion: z.string().max(40).optional(),
});

app.post('/api/v1/licenses/verify', requireSyncKey, (req: Request, res: Response) => {
  const parsed = VerifyLicenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paramètres de vérification invalides.', details: parsed.error.flatten() });
    return;
  }
  const { licenseKey, signature, installationId, externalStoreId, platform } = parsed.data;
  const formatValid = /^VRT-(SOL|COM|PRO)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(licenseKey.toUpperCase());
  const signatureValid = signature ? verifyLicenseSignature(licenseKey.toUpperCase(), signature) : false;

  res.json({
    ok: formatValid,
    formatValid,
    signatureVerified: signatureValid,
    installationId,
    externalStoreId,
    platform,
    checkedAt: new Date().toISOString(),
  });
});

const CloudSyncSchema = z.object({
  externalStoreId: z.string().min(2).max(128),
  storeName: z.string().min(1).max(160),
  licenseKey: z.string().max(64).optional(),
  installationId: z.string().min(4).max(128),
  deviceName: z.string().min(1).max(120),
  platform: z.enum(['windows', 'android']),
  appVersion: z.string().max(40).default('2.4.0'),
});

app.post('/api/v1/cloud/sync', requireSyncKey, (req: Request, res: Response) => {
  const parsed = CloudSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Payload de synchronisation invalide.' });
    return;
  }
  res.json({
    ok: true,
    accepted: true,
    externalStoreId: parsed.data.externalStoreId,
    installationId: parsed.data.installationId,
    syncedAt: new Date().toISOString(),
  });
});

// ──────────────────────────────────────────────────────────────
// Vite Middleware (Dev) or Static Dist (Prod)
// ──────────────────────────────────────────────────────────────
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Varotra server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Varotra server:', err);
  process.exit(1);
});
