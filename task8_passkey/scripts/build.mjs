import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { projectRoot, publicPath, staticFile } from './static-files.mjs';

const output = join(projectRoot, 'dist');
await rm(output, { recursive: true, force: true });

async function publish(path, required = false) {
    const source = await staticFile(path);
    if (!source) {
        if (required) throw new Error('Missing public entry point: ' + path);
        return;
    }
    const destination = join(output, path);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(source, destination);
}

async function publishAssets(directory) {
    const entries = await readdir(join(projectRoot, directory), { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    for (const entry of entries) {
        const path = directory + '/' + entry.name;
        if (entry.isDirectory() && /^[A-Za-z0-9_-]+$/.test(entry.name)) await publishAssets(path);
        else if (entry.isFile() && publicPath('/' + path)) await publish(path);
    }
}

await publish('index.html', true);
await publish('private/index.html', true);
await publishAssets('private');
await publishAssets('assets');
