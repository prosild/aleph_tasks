import { lstat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));

const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
};

export function contentType(path) {
    return types[extname(path)];
}

export function publicPath(urlPath) {
    if (urlPath === '/') return 'index.html';
    if (urlPath === '/private' || urlPath === '/private/') return 'private/index.html';
    if (urlPath === '/index.html' || urlPath === '/private/index.html') return urlPath.slice(1);
    if (/^\/(?:assets|private)(?:\/[A-Za-z0-9_-]+)*\/[A-Za-z0-9_-]+\.[a-z0-9]+$/.test(urlPath) &&
        contentType(urlPath) && extname(urlPath) !== '.html') return urlPath.slice(1);
    return undefined;
}

export async function staticFile(path) {
    const parts = path.split('/');
    let target = projectRoot;
    try {
        for (const [index, part] of parts.entries()) {
            target = resolve(target, part);
            const stat = await lstat(target);
            if (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) return undefined;
        }
        return target;
    } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;
        throw error;
    }
}
