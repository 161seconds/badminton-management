import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

export const webOrigin = 'http://127.0.0.1:4517';
export const apiOrigin = 'http://127.0.0.1:4500';
export const api = (path: string) => `${apiOrigin}/api/v1${path}`;
export const accountNumber = '0000000000';
const database = 'shuttlesync_e2e';
const docker = (...args: string[]) => promisify(execFile)('docker', args, { timeout: 120_000 });

function mongosh(container: string, script: string) {
  return docker('exec', container, 'mongosh', '--quiet', database, '--eval', script);
}

export function mongo(script: string) {
  const container = process.env.SHUTTLESYNC_E2E_MONGO;
  if (!container || !/^shuttlesync-e2e-[0-9a-f-]{36}$/.test(container)) {
    throw new Error('Playwright must start its disposable MongoDB container first');
  }
  return mongosh(container, script);
}

async function waitFor(check: () => Promise<unknown>, message: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await check();
      return;
    } catch (error) {
      lastError = error;
      await delay(500);
    }
  }
  throw new Error(message, { cause: lastError });
}

export default async function setup() {
  const project = fileURLToPath(new URL('../../ShuttleSync.API/', import.meta.url));
  execFileSync('dotnet', ['build', '--configuration', 'Release', '--nologo', '--verbosity', 'quiet'], {
    cwd: project,
    stdio: 'inherit',
  });

  const portCheck = createServer();
  portCheck.listen(Number(new URL(apiOrigin).port), '127.0.0.1');
  await once(portCheck, 'listening');
  await promisify(portCheck.close.bind(portCheck))();

  const container = `shuttlesync-e2e-${randomUUID()}`;
  let server: ChildProcess | undefined;
  const cleanup = async () => {
    try {
      if (server?.pid && server.exitCode === null && server.signalCode === null) {
        const exited = once(server, 'exit');
        server.kill();
        await exited;
      }
    } finally {
      await docker('rm', '-f', '-v', container);
    }
  };

  try {
    await docker('run', '-d', '--name', container, '-p', '127.0.0.1::27017',
      'mongo:8', '--replSet', 'rs0', '--bind_ip_all');
    await waitFor(() => mongosh(container, `
      try { rs.status(); } catch (error) {
        if (error.code !== 94) throw error;
        rs.initiate({_id: 'rs0', members: [{_id: 0, host: 'localhost:27017'}]});
      }
      if (!db.hello().isWritablePrimary) quit(1);
    `), 'MongoDB did not become primary');
    const { stdout } = await docker('port', container, '27017/tcp');
    const mongoPort = stdout.trim().split(':').at(-1);
    const webhookToken = randomBytes(32).toString('hex');
    const output = resolve(project, 'bin/Release/net10.0');
    server = spawn('dotnet', ['ShuttleSync.API.dll'], {
      cwd: output,
      stdio: ['ignore', 'inherit', 'inherit'],
      env: {
        ...process.env,
        ASPNETCORE_ENVIRONMENT: 'Development',
        DOTNET_ENVIRONMENT: 'Development',
        ASPNETCORE_URLS: apiOrigin,
        ALLOWED_ORIGINS: webOrigin,
        CLIENT_URL: webOrigin,
        MONGO_URI: `mongodb://127.0.0.1:${mongoPort}/${database}?replicaSet=rs0&directConnection=true`,
        JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
        JWT_REFRESH_SECRET: randomBytes(32).toString('hex'),
        RATE_LIMIT_MAX_REQUESTS: '1000',
        RATE_LIMIT_WINDOW_MS: '1000',
        EMAIL_USER: '',
        EMAIL_PASS: '',
        GEMINI_API_KEY: '',
        SEPAY_WEBHOOK_SECRET: '',
        SEPAY_API_TOKEN: webhookToken,
        SEPAY_ACCOUNT_NUMBER: accountNumber,
        UPLOAD_DIR: 'e2e-uploads',
      },
    });
    await once(server, 'spawn');
    await waitFor(async () => {
      const response = await fetch(api('/health'), { signal: AbortSignal.timeout(1000) });
      if (!response.ok) throw new Error(`Health returned ${response.status}`);
    }, 'ShuttleSync API did not start');
    process.env.SHUTTLESYNC_E2E_MONGO = container;
    process.env.SHUTTLESYNC_E2E_WEBHOOK_TOKEN = webhookToken;
    return cleanup;
  } catch (error) {
    await cleanup().catch(cleanupError => console.error('E2E cleanup failed', cleanupError));
    throw error;
  }
}
