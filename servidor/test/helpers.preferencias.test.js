// Pruebas de helpers/preferencias.js: las 3 subculturas preferidas se
// recalculan con los likes y el formulario solo da el valor inicial (RQFN84).

const test = require('node:test');
const assert = require('node:assert/strict');

const { combinarPreferencias, actualizarPreferencias, obtenerPreferencias } = require('../helpers/preferencias');

const p = (subcultura_id, cultura_id) => ({ subcultura_id, cultura_id });

// Base simulada: guarda usuario_preferencias en memoria y responde el conteo
// de likes que le pasa la prueba.
function basePrueba({ guardadas = [], porLikes = [] } = {}) {
    const estado = { filas: guardadas.slice(), escrituras: 0 };
    const ejecutar = async (sql, params) => {
        if (sql.startsWith('SELECT subcultura_id, cultura_id FROM usuario_preferencias')) return [estado.filas.slice()];
        if (sql.includes('FROM likes_video')) return [porLikes];
        if (sql.startsWith('DELETE FROM usuario_preferencias')) { estado.filas = []; estado.escrituras += 1; return [{}]; }
        if (sql.startsWith('INSERT INTO usuario_preferencias')) { estado.filas.push(p(params[2], params[1])); return [{}]; }
        throw new Error(`SQL inesperado: ${sql}`);
    };
    const conexion = { execute: ejecutar, beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {} };
    return { estado, pool: { execute: ejecutar, getConnection: async () => conexion } };
}

test('combinarPreferencias: likes primero, luego las guardadas, sin repetir y hasta 3', () => {
    const r = combinarPreferencias([p(48, 6), p(8, 1)], [p(8, 1), p(11, 2), p(33, 5)]);
    assert.deepEqual(r, [p(48, 6), p(8, 1), p(11, 2)]);
});

test('actualizarPreferencias: reemplaza el formulario con las subculturas más likeadas', async () => {
    const { pool, estado } = basePrueba({
        guardadas: [p(1, 1), p(11, 2), p(33, 5)],
        porLikes: [p(48, 6), p(42, 6), p(12, 2)]
    });
    const r = await actualizarPreferencias(pool, 7);
    assert.deepEqual(r, [p(48, 6), p(42, 6), p(12, 2)]);
    assert.deepEqual(estado.filas, [p(48, 6), p(42, 6), p(12, 2)]);
});

test('actualizarPreferencias: con likes en menos de 3 subculturas completa con las guardadas', async () => {
    const { pool, estado } = basePrueba({ guardadas: [p(1, 1), p(11, 2), p(33, 5)], porLikes: [p(48, 6)] });
    await actualizarPreferencias(pool, 7);
    assert.deepEqual(estado.filas, [p(48, 6), p(1, 1), p(11, 2)]);
});

test('actualizarPreferencias: no escribe sin likes, si nada cambió o si falta el formulario', async () => {
    const sinLikes = basePrueba({ guardadas: [p(1, 1)], porLikes: [] });
    await actualizarPreferencias(sinLikes.pool, 7);
    assert.equal(sinLikes.estado.escrituras, 0);

    const igual = basePrueba({ guardadas: [p(48, 6), p(1, 1)], porLikes: [p(48, 6), p(1, 1)] });
    await actualizarPreferencias(igual.pool, 7);
    assert.equal(igual.estado.escrituras, 0);

    const sinFormulario = basePrueba({ guardadas: [], porLikes: [p(48, 6)] });
    await actualizarPreferencias(sinFormulario.pool, 7);
    assert.equal(sinFormulario.estado.escrituras, 0);
    assert.deepEqual(sinFormulario.estado.filas, []);
});

test('obtenerPreferencias: subculturas en orden y sus culturas sin repetir', async () => {
    const { pool } = basePrueba({ guardadas: [p(48, 6), p(42, 6), p(12, 2)] });
    assert.deepEqual(await obtenerPreferencias(pool, 7), { subculturas: [48, 42, 12], culturas: [6, 2] });
});

// ---------------------------------------------------------------- mezcla
const { mezclarPorPreferencias } = require('../helpers/preferencias');

// Catálogo: subculturas 1, 2 y 3 (favoritas, cultura 10), 4 y 5 (cultura 10,
// no favoritas), 6, 7 y 8 (cultura 20), 30 videos cada una.
function catalogo() {
    const lista = [];
    let id = 1;
    for (const [s, c] of [[1, 10], [2, 10], [3, 10], [4, 10], [5, 10], [6, 20], [7, 20], [8, 20]]) {
        for (let i = 0; i < 30; i += 1) lista.push({ id: id++, subcultura_id: s, cultura_id: c });
    }
    return lista;
}
const prefs = { subculturas: [1, 2, 3], culturas: [10] };

test('mezcla: los primeros 60 son solo de las 3 favoritas y están revueltos', () => {
    const r = mezclarPorPreferencias(catalogo(), prefs, 'semilla-a');
    const primeros = r.slice(0, 60);
    assert.ok(primeros.every((v) => [1, 2, 3].includes(v.subcultura_id)));
    for (const s of [1, 2, 3]) assert.ok(primeros.filter((v) => v.subcultura_id === s).length >= 10, `poca ${s}`);
    // Salen en tandas cortas: nunca más de 5 seguidos de la misma subcultura.
    let cambios = 0;
    let racha = 1;
    for (let i = 1; i < 60; i += 1) {
        if (primeros[i].subcultura_id !== primeros[i - 1].subcultura_id) { cambios += 1; racha = 1; } else racha += 1;
        assert.ok(racha <= 5, `racha de ${racha} en la posición ${i}`);
    }
    assert.ok(cambios >= 11, `solo ${cambios} cambios`);
});

test('mezcla: las tandas son de 1 a 5 y ninguna cruza el final de una página de 30', () => {
    for (const semilla of ['a', 'b', 'c', 'd', 'e']) {
        const r = mezclarPorPreferencias(catalogo(), prefs, semilla);
        const tamanos = new Set();
        let inicio = 0;
        for (let i = 1; i <= r.length; i += 1) {
            const corta = i === r.length || r[i].subcultura_id !== r[i - 1].subcultura_id || i % 30 === 0;
            if (corta) {
                const largo = i - inicio;
                if (i <= 180) {
                    tamanos.add(Math.min(largo, 5));
                    assert.ok(Math.floor(inicio / 30) === Math.floor((i - 1) / 30), `tanda cruza la página en ${inicio}`);
                }
                inicio = i;
            }
        }
        assert.ok(tamanos.size >= 3, `tamaños poco variados con semilla ${semilla}`);
    }
});

test('mezcla: el bloque 2 suma una subcultura (de su cultura favorita) y el 3 dos más', () => {
    const r = mezclarPorPreferencias(catalogo(), prefs, 'semilla-a');
    const subs = (a, b) => new Set(r.slice(a, b).map((v) => v.subcultura_id));
    const b2 = subs(60, 120);
    const nuevasB2 = [...b2].filter((s) => ![1, 2, 3].includes(s));
    assert.equal(nuevasB2.length, 1);
    assert.ok([4, 5].includes(nuevasB2[0]), 'primero entra una de la cultura favorita');
    const nuevasB3 = [...subs(120, 180)].filter((s) => ![1, 2, 3, ...nuevasB2].includes(s));
    assert.ok(nuevasB3.length <= 2);
});

test('mezcla: no pierde ni repite videos, y es estable con la misma semilla', () => {
    const base = catalogo();
    const a = mezclarPorPreferencias(base, prefs, 'x');
    assert.equal(a.length, base.length);
    assert.equal(new Set(a.map((v) => v.id)).size, base.length);
    assert.deepEqual(mezclarPorPreferencias(base, prefs, 'x').map((v) => v.id), a.map((v) => v.id));
    assert.notDeepEqual(mezclarPorPreferencias(base, prefs, 'y').map((v) => v.id), a.map((v) => v.id));
});

test('mezcla: si las favoritas tienen pocos videos, el primer bloque se llena con las siguientes', () => {
    const base = catalogo().filter((v) => v.subcultura_id > 3 || v.id % 10 === 0); // 3 por favorita
    const r = mezclarPorPreferencias(base, prefs, 'z');
    assert.ok(r.slice(0, 60).filter((v) => [1, 2, 3].includes(v.subcultura_id)).length === 9);
    assert.equal(r.length, base.length);
});

test('mezcla: sin preferencias o sin videos de ellas deja el orden normal', () => {
    const base = catalogo();
    assert.deepEqual(mezclarPorPreferencias(base, { subculturas: [], culturas: [] }, 's'), base);
    assert.deepEqual(mezclarPorPreferencias(base, { subculturas: [99], culturas: [] }, 's'), base);
});
