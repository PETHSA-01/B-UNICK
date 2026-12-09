// Pruebas de helpers/preferencias.js: las 3 subculturas preferidas se
// recalculan con los likes y el formulario solo da el valor inicial (RQFN84).

const test = require('node:test');
const assert = require('node:assert/strict');

const { combinarPreferencias, ordenarPorCultura, actualizarPreferencias, obtenerPreferencias } = require('../helpers/preferencias');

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

test('ordenarPorCultura: va primero la cultura con más likes aunque su subcultura tenga menos', () => {
    // Caso real: Gótico romántico 6 likes (Gótico 9), Angura kei 7 (Visual Kei 7),
    // Punk clásico 5 (Punk 12 en total).
    const r = ordenarPorCultura([
        { subcultura_id: 34, cultura_id: 5, likes: 7, likes_cultura: 7, ultimo: '2026-12-09' },
        { subcultura_id: 2, cultura_id: 1, likes: 6, likes_cultura: 9, ultimo: '2026-12-08' },
        { subcultura_id: 19, cultura_id: 3, likes: 5, likes_cultura: 12, ultimo: '2026-12-07' }
    ]);
    assert.deepEqual(r.map((x) => x.cultura_id), [3, 1, 5]);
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

// Catálogo: favoritas 1 y 2 (cultura 10) y 3 (cultura 20); no favoritas 4
// (cultura 10), 5 (cultura 20) y 6, 7, 8 (cultura 30). 40 videos cada una.
function catalogo() {
    const lista = [];
    let id = 1;
    for (const [s, c] of [[1, 10], [2, 10], [3, 20], [4, 10], [5, 20], [6, 30], [7, 30], [8, 30]]) {
        for (let i = 0; i < 40; i += 1) lista.push({ id: id++, subcultura_id: s, cultura_id: c });
    }
    return lista;
}
const prefs = { subculturas: [1, 2, 3], culturas: [10, 20] };

// Tandas = rachas seguidas de la misma cultura, cortadas al final de cada
// página de 30.
function tandas(lista, hasta) {
    const salida = [];
    let inicio = 0;
    for (let i = 1; i <= hasta; i += 1) {
        if (i === hasta || lista[i].cultura_id !== lista[i - 1].cultura_id || i % 30 === 0) {
            salida.push({ inicio, largo: i - inicio, cultura: lista[inicio].cultura_id });
            inicio = i;
        }
    }
    return salida;
}

test('mezcla: los primeros 60 son solo de las 3 favoritas, revueltos por cultura', () => {
    const r = mezclarPorPreferencias(catalogo(), prefs, 'semilla-a');
    const primeros = r.slice(0, 60);
    assert.ok(primeros.every((v) => [1, 2, 3].includes(v.subcultura_id)));
    for (const s of [1, 2, 3]) assert.ok(primeros.filter((v) => v.subcultura_id === s).length >= 8, `poca ${s}`);
    // Dentro de la cultura 10 se mezclan sus dos subculturas favoritas.
    const de10 = primeros.filter((v) => v.cultura_id === 10).map((v) => v.subcultura_id);
    let cambios10 = 0;
    for (let i = 1; i < de10.length; i += 1) if (de10[i] !== de10[i - 1]) cambios10 += 1;
    assert.ok(cambios10 >= 5, `la cultura 10 no mezcla sus subculturas (${cambios10})`);
});

test('mezcla: tandas de 1 a 5 de la misma cultura, alternando culturas y sin cruzar páginas de 30', () => {
    for (const semilla of ['a', 'b', 'c', 'd', 'e']) {
        const r = mezclarPorPreferencias(catalogo(), prefs, semilla);
        const t = tandas(r, 60);
        const tamanos = new Set(t.map((x) => x.largo));
        for (const x of t) {
            assert.ok(x.largo >= 1 && x.largo <= 5, `tanda de ${x.largo} con semilla ${semilla}`);
            assert.equal(Math.floor(x.inicio / 30), Math.floor((x.inicio + x.largo - 1) / 30));
        }
        assert.ok(tamanos.size >= 3, `tamaños poco variados con semilla ${semilla}`);
        assert.ok(t.length >= 12, `pocas tandas con semilla ${semilla}`);
    }
});

test('mezcla: el bloque 2 suma una subcultura de sus culturas favoritas', () => {
    const r = mezclarPorPreferencias(catalogo(), prefs, 'semilla-a');
    const nuevas = [...new Set(r.slice(60, 120).map((v) => v.subcultura_id))].filter((s) => ![1, 2, 3].includes(s));
    assert.equal(nuevas.length, 1);
    assert.ok([4, 5].includes(nuevas[0]));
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
    const base = catalogo().filter((v) => v.subcultura_id > 3 || v.id % 10 === 0); // 4 por favorita
    const r = mezclarPorPreferencias(base, prefs, 'z');
    assert.equal(r.slice(0, 60).filter((v) => [1, 2, 3].includes(v.subcultura_id)).length, 12);
    assert.equal(r.length, base.length);
});

test('mezcla: sin preferencias o sin videos de ellas deja el orden normal', () => {
    const base = catalogo();
    assert.deepEqual(mezclarPorPreferencias(base, { subculturas: [], culturas: [] }, 's'), base);
    assert.deepEqual(mezclarPorPreferencias(base, { subculturas: [99], culturas: [] }, 's'), base);
});
