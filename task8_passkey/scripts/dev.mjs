import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { appConfig } from '../server/config.mjs';
import { createHandler } from '../server/http.mjs';
import { writeInviteFile } from './provision-data.mjs';
import { seedFixtures } from './seed.mjs';
import { contentType, publicPath, staticFile } from './static-files.mjs';

const port = Number(process.env.T08_PORT ?? 4178);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid T08_PORT.');
const config = appConfig('http://localhost:' + port, 'localhost', { local: true });
const db = await PGlite.create();
await db.exec(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
await db.exec(await readFile(new URL('../db/runtime-role.sql', import.meta.url), 'utf8'));
const invites = await seedFixtures(db, config.origin);
if (process.env.T08_DEV_INVITES_FILE) await writeInviteFile(process.env.T08_DEV_INVITES_FILE, invites);
await db.exec('SET ROLE t08_app');
const api = createHandler(db, config);

const server = createServer(async (req, res) => {
    try {
        const url = new URL(req.url, config.origin);
        if (url.pathname === '/api/t08') return api(req, res);

        const path = publicPath(decodeURIComponent(url.pathname));
        if (!path || !['GET', 'HEAD'].includes(req.method)) {
            res.writeHead(404).end();
            return;
        }
        if (req.headers.host === '127.0.0.1:' + port && path === 'private/index.html') {
            res.writeHead(308, { Location: config.origin + '/private/' }).end();
            return;
        }
        const file = await staticFile(path);
        if (!file) {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, {
            'Content-Type': contentType(file),
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
        });
        if (req.method === 'HEAD') res.end();
        else createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch {
        res.writeHead(400).end();
    }
});

server.listen(port, '127.0.0.1', () => console.log('T08 개발 서버 ' + config.origin));
