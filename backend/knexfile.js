require('dotenv').config();

const client = process.env.DB_CLIENT || 'pg';

function buildPgConnection() {
  const connection = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || 'postgres',
    database: process.env.DB_NAME || 'restaurant_delivery',
    // Prevent hung logins when the DB is asleep/unreachable (pg ignores knex createTimeout alone).
    connectionTimeoutMillis: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 15000,
    keepAlive: true,
  };

  const host = String(connection.host || '');
  if (
    host.includes('neon.tech')
    || host.includes('supabase.co')
    || host.includes('supabase.com')
    || process.env.DB_SSL === 'true'
  ) {
    connection.ssl = { rejectUnauthorized: false };
  }

  return connection;
}

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

const pgConfig = {
  client: 'pg',
  connection: buildPgConnection(),
  pool: {
    min: 0,
    // Vercel/serverless: keep pool tiny so cold starts do not exhaust connections.
    max: isServerless ? 1 : 5,
    // Fail fast instead of hanging login/API when DB is saturated.
    acquireTimeoutMillis: isServerless ? 8000 : 20000,
    createTimeoutMillis: isServerless ? 8000 : 20000,
    idleTimeoutMillis: isServerless ? 1000 : 30000,
    propagateCreateError: true,
  },
  migrations: {
    directory: './database/migrations',
  },
  seeds: {
    directory: './database/seeds',
  },
};

const sqliteConfig = {
  client: 'sqlite3',
  connection: {
    filename: process.env.DB_FILENAME || './database/restaurant.db',
  },
  useNullAsDefault: true,
  migrations: {
    directory: './database/migrations',
  },
  seeds: {
    directory: './database/seeds',
  },
};

module.exports = client === 'sqlite3' ? sqliteConfig : pgConfig;
