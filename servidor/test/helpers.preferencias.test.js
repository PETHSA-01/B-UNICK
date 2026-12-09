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
