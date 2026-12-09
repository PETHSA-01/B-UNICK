// Preferencias de culturas/subculturas de cada usuaria (RQFN11-13 y RQFN84).
//
// Lo que elige en el formulario del primer ingreso es solo el valor inicial:
// cada vez que da o quita un "me gusta", el sistema recalcula sus 3
// subculturas con más likes y las guarda en `usuario_preferencias`, en orden
// (la de más likes primero). El feed del inicio ordena con esa lista.
//
// Si todavía no tiene likes en 3 subculturas distintas, los lugares que faltan
// se completan con las preferencias guardadas (al principio, las del
// formulario), sin repetir.

const MAX_PREFERENCIAS = 3;

// Une las subculturas con más likes con las guardadas, sin repetir, hasta 3.
// Ambas listas llegan ordenadas: [{ subcultura_id, cultura_id }].
function combinarPreferencias(porLikes, guardadas, max = MAX_PREFERENCIAS) {
    const salida = [];
    const vistas = new Set();
    for (const p of [...(porLikes || []), ...(guardadas || [])]) {
        const subcultura = Number(p.subcultura_id);
        const cultura = Number(p.cultura_id);
        if (!subcultura || !cultura || vistas.has(subcultura)) continue;
        vistas.add(subcultura);
        salida.push({ subcultura_id: subcultura, cultura_id: cultura });
        if (salida.length >= max) break;
    }
    return salida;
}

function mismasPreferencias(a, b) {
    return a.length === b.length && a.every((p, i) => p.subcultura_id === Number(b[i].subcultura_id));
}

async function leerPreferencias(db, usuarioId) {
    const [filas] = await db.execute(
        `SELECT subcultura_id, cultura_id FROM usuario_preferencias
         WHERE usuario_id = ? ORDER BY id ASC`,
        [usuarioId]
    );
    return filas.map((f) => ({ subcultura_id: Number(f.subcultura_id), cultura_id: Number(f.cultura_id) }));
}

// Las 3 subculturas que más se repiten entre los videos que le gustaron. En
// empate gana la del like más reciente.
async function subculturasMasLikeadas(db, usuarioId) {
    const [filas] = await db.execute(
        `SELECT v.subcultura_id, v.cultura_id, COUNT(*) AS likes, MAX(lv.fecha) AS ultimo
         FROM likes_video lv
         JOIN videos v ON v.id = lv.video_id
         WHERE lv.usuario_id = ?
         GROUP BY v.subcultura_id, v.cultura_id
         ORDER BY likes DESC, ultimo DESC, v.subcultura_id ASC
         LIMIT ${MAX_PREFERENCIAS}`,
        [usuarioId]
    );
    return filas.map((f) => ({ subcultura_id: Number(f.subcultura_id), cultura_id: Number(f.cultura_id) }));
}

// Recalcula y guarda las preferencias. No escribe nada si todavía no llenó el
// formulario del primer ingreso (su valor inicial; si se escribieran antes, el
// formulario ya no se le mostraría) ni si no tiene ningún like. Devuelve la
// lista vigente.
async function actualizarPreferencias(pool, usuarioId) {
    const guardadas = await leerPreferencias(pool, usuarioId);
    if (guardadas.length === 0) return guardadas;
    const porLikes = await subculturasMasLikeadas(pool, usuarioId);
    if (porLikes.length === 0) return guardadas;

    const nuevas = combinarPreferencias(porLikes, guardadas);
    if (mismasPreferencias(nuevas, guardadas)) return guardadas;

    const conexion = await pool.getConnection();
    try {
        await conexion.beginTransaction();
        await conexion.execute('DELETE FROM usuario_preferencias WHERE usuario_id = ?', [usuarioId]);
        for (const p of nuevas) {
            await conexion.execute(
                'INSERT INTO usuario_preferencias (usuario_id, cultura_id, subcultura_id) VALUES (?, ?, ?)',
                [usuarioId, p.cultura_id, p.subcultura_id]
            );
        }
        await conexion.commit();
    } catch (error) {
        await conexion.rollback();
        throw error;
    } finally {
        conexion.release();
    }
    return nuevas;
}

// Lo que usa el feed: subculturas en orden de preferencia y sus culturas sin
// repetir, en el mismo orden. Si la cuenta no tiene nada guardado (cuentas
// anteriores al formulario), se calcula al vuelo con sus likes.
async function obtenerPreferencias(pool, usuarioId) {
    let lista = await leerPreferencias(pool, usuarioId);
    if (lista.length === 0) lista = await subculturasMasLikeadas(pool, usuarioId);
    const culturas = [];
    for (const p of lista) if (!culturas.includes(p.cultura_id)) culturas.push(p.cultura_id);
    return { subculturas: lista.map((p) => p.subcultura_id), culturas };
}

module.exports = {
    MAX_PREFERENCIAS,
    combinarPreferencias,
    actualizarPreferencias,
    obtenerPreferencias
};
