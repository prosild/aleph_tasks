import { first } from './database.mjs';
import { RequestError, requireSession } from './credentials.mjs';

export async function listMaterials(db, sessionHash) {
    const session = await requireSession(db, sessionHash);
    const { rows } = await db.query(
        'SELECT id, title, body FROM t08_private.materials WHERE account_id = $1 ORDER BY id',
        [session.account_id]);
    return { materials: rows };
}

export async function getMaterial(db, sessionHash, id) {
    const session = await requireSession(db, sessionHash);
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
        throw new RequestError(404, 'MATERIAL_NOT_FOUND', '자료를 찾을 수 없습니다.');
    }
    const material = await first(db,
        'SELECT id, title, body FROM t08_private.materials WHERE account_id = $1 AND id = $2',
        [session.account_id, id]);
    if (!material) throw new RequestError(404, 'MATERIAL_NOT_FOUND', '자료를 찾을 수 없습니다.');
    return { material };
}
