import { existsSync } from 'node:fs';
import { loadEnvFile } from 'node:process';

if (existsSync('.env')) {
  loadEnvFile('.env');
}

const port = Number(process.env.PORT ?? 3001);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

export const config = {
  port,
  databaseUrl:
    process.env.DATABASE_URL ||
    'postgresql://sliqdesk:sliqdesk_dev_password@127.0.0.1:5433/sliqdesk',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
};
