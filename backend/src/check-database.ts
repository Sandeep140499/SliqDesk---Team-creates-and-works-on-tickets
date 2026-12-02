import assert from 'node:assert/strict';
import { config } from './config.js';
import { Store } from './db.js';

const store = new Store(config.databaseUrl);
try {
  await store.initialize();
  const database = await store.get<{ name: string }>('SELECT current_database() AS name');
  const tables = await store.all<{ tablename: string }>(
    'SELECT tablename FROM pg_tables WHERE schemaname = current_schema()',
  );
  for (const name of ['organizations', 'users', 'sessions', 'tickets', 'comments', 'events']) {
    assert.ok(
      tables.some((table) => table.tablename === name),
      `Missing table: ${name}`,
    );
  }
  console.log('PostgreSQL connection: OK');
  console.log('Database:', database?.name);
  console.log('Tables ready: organizations, users, sessions, tickets, comments, events');
} finally {
  await store.close();
}
