import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'dotenv';
// Workspace scripts run with apps/api as cwd, while the documented .env lives at the repo root.
const envCandidates = [resolve(process.cwd(), '.env'), resolve(process.cwd(), '..', '.env'), resolve(process.cwd(), '..', '..', '.env')];
const envPath = envCandidates.find((candidate) => existsSync(candidate));
if (envPath)
    config({ path: envPath });
