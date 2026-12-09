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

// Las 3 subculturas que más se repiten entre los videos que le gustaron (en
// empate gana la del like más reciente), ordenadas por su CULTURA: primero la
// subcultura de la cultura con más likes en total, aunque la subcultura en sí
// tenga menos likes que otra. El inicio mezcla por cultura, así que la cultura
// con más likes es la que debe ir primero.
async function subculturasMasLikeadas(db, usuarioId) {
    const [filas] = await db.execute(
        `SELECT v.subcultura_id, v.cultura_id, COUNT(*) AS likes, MAX(lv.fecha) AS ultimo,
                (SELECT COUNT(*) FROM likes_video l2
                 JOIN videos v2 ON v2.id = l2.video_id
                 WHERE l2.usuario_id = ? AND v2.cultura_id = v.cultura_id) AS likes_cultura
         FROM likes_video lv
         JOIN videos v ON v.id = lv.video_id
         WHERE lv.usuario_id = ?
         GROUP BY v.subcultura_id, v.cultura_id
         ORDER BY likes DESC, ultimo DESC, v.subcultura_id ASC
         LIMIT ${MAX_PREFERENCIAS}`,
        [usuarioId, usuarioId]
    );
    return ordenarPorCultura(filas);
}

// Ordena las subculturas elegidas por los likes totales de su cultura; en
// empate, por los likes de la subcultura y luego por el like más reciente.
function ordenarPorCultura(filas) {
    const fecha = (f) => new Date(f.ultimo || 0).getTime();
    return filas
        .slice()
        .sort((a, b) => (Number(b.likes_cultura) || 0) - (Number(a.likes_cultura) || 0)
            || (Number(b.likes) || 0) - (Number(a.likes) || 0)
            || fecha(b) - fecha(a))
        .map((f) => ({ subcultura_id: Number(f.subcultura_id), cultura_id: Number(f.cultura_id) }));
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

// -------------------------------------------------------------------
// Mezcla del inicio. En lugar de mostrar todos los videos de la subcultura
// favorita nº 1 y después todos los de la nº 2, el feed se arma en bloques
// de 60:
//   · bloque 1: videos revueltos de sus 3 subculturas preferidas;
//   · bloque 2: entra 1 subcultura más; bloque 3: entran 2 más; bloque 4: 3…
// Las subculturas que se van sumando son primero las de sus culturas
// favoritas (en orden de preferencia) y luego las demás, de la que tiene más
// videos a la que tiene menos. Si un bloque se queda sin videos antes de
// llenarse, se suma la siguiente subcultura en ese momento. Cuando se acaban
// los videos de sus 3 preferidas, termina el bloque en curso y lo que sobra
// sigue en el orden normal del feed.
// Dentro de un bloque los videos salen en tandas por cultura: se elige al
// azar una de las culturas de las subculturas activas (distinta de la
// anterior si hay otra disponible) y se toman de 1 a 5 videos seguidos de
// ella, número también al azar; cada video de la tanda sale de una de sus
// subculturas activas, también al azar. Una tanda nunca cruza el
// final de una página de 30: si el número que sale rebasa lo que falta para
// completar la página, solo se toman los que faltan.
// La semilla hace la mezcla estable mientras se pagina (la misma semilla da
// el mismo orden) y distinta en cada visita al inicio.
// -------------------------------------------------------------------
const TAMANO_BLOQUE = 60;
const TAMANO_PAGINA = 30;
const TANDA_MAXIMA = 5;

// Generador pseudoaleatorio con semilla (mulberry32 sobre un hash del texto).
function generador(semilla) {
    let h = 1779033703;
    for (const c of String(semilla)) {
        h = Math.imul(h ^ c.charCodeAt(0), 3432918353);
        h = (h << 13) | (h >>> 19);
    }
    let a = h >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function revolver(lista, azar) {
    const copia = lista.slice();
    for (let i = copia.length - 1; i > 0; i -= 1) {
        const j = Math.floor(azar() * (i + 1));
        [copia[i], copia[j]] = [copia[j], copia[i]];
    }
    return copia;
}

// `videos` llega en el orden normal del feed; cada elemento necesita
// subcultura_id y cultura_id. Devuelve los mismos elementos reordenados.
function mezclarPorPreferencias(videos, preferencias, semilla, tamano = TAMANO_BLOQUE) {
    const favoritas = (preferencias?.subculturas || []).map(Number);
    const culturas = (preferencias?.culturas || []).map(Number);
    if (favoritas.length === 0 || videos.length === 0) return videos.slice();

    const azar = generador(semilla);
    const grupos = new Map();
    const culturaDe = new Map();
    for (const v of videos) {
        const s = Number(v.subcultura_id);
        if (!grupos.has(s)) grupos.set(s, []);
        grupos.get(s).push(v);
        culturaDe.set(s, Number(v.cultura_id));
    }
    const pozos = new Map([...grupos].map(([s, lista]) => [s, revolver(lista, azar)]));
    const quedan = (s) => (pozos.get(s) || []).length > 0;

    const activas = favoritas.filter((s) => pozos.has(s));
    if (activas.length === 0) return videos.slice();

    const rango = (s) => {
        const i = culturas.indexOf(culturaDe.get(s));
        return i === -1 ? 99 : i;
    };
    const empate = new Map([...pozos.keys()].map((s) => [s, azar()]));
    const pendientes = [...pozos.keys()]
        .filter((s) => !favoritas.includes(s))
        .sort((a, b) => rango(a) - rango(b)
            || grupos.get(b).length - grupos.get(a).length
            || empate.get(a) - empate.get(b));

    const salida = [];
    let anterior = null;
    for (let bloque = 0; favoritas.some(quedan); bloque += 1) {
        for (let k = 0; k < bloque && pendientes.length > 0; k += 1) activas.push(pendientes.shift());
        let enBloque = 0;
        while (enBloque < tamano) {
            const conVideos = activas.filter(quedan);
            if (conVideos.length === 0) {
                if (pendientes.length === 0) break;
                activas.push(pendientes.shift());
                continue;
            }
            const culturasDisponibles = [...new Set(conVideos.map((c) => culturaDe.get(c)))];
            const candidatas = culturasDisponibles.length > 1
                ? culturasDisponibles.filter((c) => c !== anterior)
                : culturasDisponibles;
            const cultura = candidatas[Math.floor(azar() * candidatas.length)];
            const deLaCultura = conVideos.filter((c) => culturaDe.get(c) === cultura);
            const disponibles = deLaCultura.reduce((n, c) => n + pozos.get(c).length, 0);
            const tanda = Math.min(
                1 + Math.floor(azar() * TANDA_MAXIMA),
                disponibles,
                tamano - enBloque,
                TAMANO_PAGINA - (salida.length % TAMANO_PAGINA)
            );
            for (let k = 0; k < tanda; k += 1) {
                const conRestantes = deLaCultura.filter(quedan);
                const sub = conRestantes[Math.floor(azar() * conRestantes.length)];
                salida.push(pozos.get(sub).shift());
            }
            enBloque += tanda;
            anterior = cultura;
        }
        if (enBloque < tamano) break;
    }

    const usados = new Set(salida);
    for (const v of videos) if (!usados.has(v)) salida.push(v);
    return salida;
}

module.exports = {
    TAMANO_BLOQUE,
    TAMANO_PAGINA,
    TANDA_MAXIMA,
    mezclarPorPreferencias,
    MAX_PREFERENCIAS,
    combinarPreferencias,
    ordenarPorCultura,
    actualizarPreferencias,
    obtenerPreferencias
};
