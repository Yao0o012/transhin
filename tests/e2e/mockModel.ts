import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

export type ModelHandler = (request: Request) => Response | Promise<Response>;

// Chromium can bypass context.route for extension service workers after a host
// grant. Terminate HTTP(S) in this test profile only. Nothing is forwarded.
export async function mockModels(profile: string) {
  const handlers = new Map<string, ModelHandler>();
  // A Request follows its controller through a weak reference in Node. Keep
  // the request alive while a delayed handler waits for a real disconnect.
  const pending = new Set<Request>();
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, 'https://' + req.headers.host);
    const handler = handlers.get(url.origin);
    if (!handler) return res.writeHead(502).end();
    const controller = new AbortController();
    res.on('close', () => controller.abort());
    const request = new Request(url, {
      method: req.method, headers: req.headers as HeadersInit, signal: controller.signal,
      body: req.method === 'POST' ? await text(req) : undefined,
    });
    pending.add(request);
    try {
      const reply = await handler(request);
      if (!reply.status) return res.destroy();
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(Buffer.from(await reply.arrayBuffer()));
    } finally {
      pending.delete(request);
    }
  }

  const keyFile = join(profile, 'fixture.key');
  const cert = execFileSync('openssl', [
    'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
    '-nodes', '-days', '1', '-subj', '/CN=model.test', '-keyout', keyFile,
  ], { stdio: ['ignore', 'pipe', 'ignore'] });
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  const pin = createHash('sha256').update(spki).digest('base64');
  const https = createSecureServer({ cert, key: await readFile(keyFile) }, handle);
  const proxy = createServer(handle);
  proxy.on('connect', (_, socket) => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    https.emit('connection', socket);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const address = proxy.address();
  if (!address || typeof address === 'string') throw Error('No fixture address');
  return {
    args: [
      '--proxy-server=http://127.0.0.1:' + address.port,
      '--proxy-bypass-list=<-loopback>',
      '--ignore-certificate-errors-spki-list=' + pin,
    ],
    mockModel(baseUrl: string, handler: ModelHandler) {
      handlers.set(new URL(baseUrl).origin, handler);
    },
    close() { proxy.close(); },
  };
}
