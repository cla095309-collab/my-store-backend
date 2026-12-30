import crypto from 'node:crypto';

type JsonRecord = Record<string, unknown>;

export type JwtSignOptions = {
  expiresInSeconds: number;
};

export type JwtVerified<TPayload extends JsonRecord> = {
  header: JsonRecord;
  payload: TPayload & { iat: number; exp: number };
};

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  return Buffer.from(padded, 'base64');
}

function hmacSha256(data: string, secret: string): Buffer {
  return crypto.createHmac('sha256', secret).update(data).digest();
}

function timingSafeEqual(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function jwtSign<TPayload extends JsonRecord>(
  payload: TPayload,
  secret: string,
  options: JwtSignOptions
): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + Math.max(1, Math.floor(options.expiresInSeconds));

  const header = { alg: 'HS256', typ: 'JWT' };
  const fullPayload = { ...payload, iat: now, exp };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = base64UrlEncode(hmacSha256(signingInput, secret));

  return `${signingInput}.${signature}`;
}

export function jwtVerify<TPayload extends JsonRecord>(
  token: string,
  secret: string
): JwtVerified<TPayload> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Invalid token');

  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const headerRaw = base64UrlDecode(encodedHeader).toString('utf8');
  const payloadRaw = base64UrlDecode(encodedPayload).toString('utf8');

  let header: JsonRecord;
  let payload: any;
  try {
    header = JSON.parse(headerRaw) as JsonRecord;
    payload = JSON.parse(payloadRaw);
  } catch {
    throw new Error('Invalid token');
  }

  if (header.alg !== 'HS256' || header.typ !== 'JWT') throw new Error('Invalid token');

  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = hmacSha256(signingInput, secret);
  const providedSig = base64UrlDecode(encodedSig);
  if (!timingSafeEqual(expectedSig, providedSig)) throw new Error('Invalid token');

  const now = Math.floor(Date.now() / 1000);
  const exp = Number(payload?.exp);
  const iat = Number(payload?.iat);
  if (!Number.isFinite(exp) || !Number.isFinite(iat)) throw new Error('Invalid token');
  if (now >= exp) throw new Error('Token expired');

  return { header, payload };
}

