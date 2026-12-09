import 'express-session';
import type { RoleCode } from './authz.js';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    activeSchoolId?: string;
    role?: RoleCode;
    platformRole?: RoleCode | null;
    csrfToken?: string;
    mfaVerifiedAt?: number;
    authenticatedAt?: number;
    lastSeenAt?: number;
    authVersion?: number;
  }
}
