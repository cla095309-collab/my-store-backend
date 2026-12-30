import type express from 'express';
import { jwtVerify } from '../lib/jwt';

export type AdminTokenPayload = {
  sub: 'admin';
  role: 'admin';
  email: string;
};

declare global {
  // eslint-disable-next-line no-var
  var __adminAuthTypes: unknown;
}

declare module 'express-serve-static-core' {
  interface Request {
    admin?: AdminTokenPayload;
  }
}

export function requireAdminAuth(secret: string): express.RequestHandler {
  return (req, res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!token) {
      return res.status(401).json({ message: 'Missing auth token' });
    }

    try {
      const { payload } = jwtVerify<AdminTokenPayload>(token, secret);
      if (payload.sub !== 'admin' || payload.role !== 'admin') {
        return res.status(403).json({ message: 'Forbidden' });
      }
      req.admin = payload;
      next();
    } catch (err: any) {
      const msg = typeof err?.message === 'string' ? err.message : 'Invalid token';
      return res.status(401).json({ message: msg });
    }
  };
}

