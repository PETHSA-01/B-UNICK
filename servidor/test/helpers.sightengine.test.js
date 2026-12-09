// Pruebas unitarias de helpers/sightengine.js: interpretación de la respuesta
// de moderación (umbral 15%, RQFN60/66) y armado de fotogramas de video
// (RQFN59). No hacen llamadas de red.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    UMBRAL_CONTENIDO,
    MODELOS_POR_DEFECTO,
    FOTOGRAMAS_VIDEO,
    modelos,
    fotogramasVideo,
    motivosDeResultado,
    umbralDeRuta
} = require('../helpers/sightengine');

test('UMBRAL_CONTENIDO es 0.15 (mas del 15% rechaza)', () => {
    assert.equal(UMBRAL_CONTENIDO, 0.15);
});

test('motivosDeResultado: detecta modelos numericos directos sobre el umbral', () => {
    assert.deepEqual(motivosDeResultado({ weapon: 0.8 }), ['armas']);
    assert.deepEqual(motivosDeResultado({ violence: 0.9 }), ['violencia']);
    assert.deepEqual(motivosDeResultado({ alcohol: 0.16 }), ['alcohol']);
    assert.deepEqual(motivosDeResultado({ 'self-harm': 0.3 }), ['autolesión']);
    assert.deepEqual(motivosDeResultado({ offensive: 0.6 }), ['contenido ofensivo']);
});

// Revisión 2026-12 (falso positivo con el video eiko_gyaru): "ofensivo" se
// rechaza a partir del 50% y "levemente sugerente" no cuenta como desnudez.
test('motivosDeResultado: ofensivo usa umbral de 50%, no de 15%', () => {
    assert.deepEqual(motivosDeResultado({ offensive: 0.25 }), []);
    assert.deepEqual(motivosDeResultado({ offensive: 0.5 }), []);
    assert.deepEqual(motivosDeResultado({ offensive: 0.51 }), ['contenido ofensivo']);
    assert.deepEqual(motivosDeResultado({ offensive: { prob: 0.21 } }), []);
    assert.deepEqual(motivosDeResultado({ offensive: { prob: 0.7 } }), ['contenido ofensivo']);
});

test('motivosDeResultado: levemente sugerente no rechaza; el resto de desnudez sigue en 15%', () => {
    assert.deepEqual(motivosDeResultado({ nudity: { mildly_suggestive: 0.95 } }), []);
    assert.deepEqual(motivosDeResultado({ nudity: { very_suggestive: 0.2 } }), ['contenido muy sugerente']);
    assert.deepEqual(motivosDeResultado({ nudity: { suggestive: 0.16 } }), ['contenido sexualmente sugerente']);
    assert.deepEqual(motivosDeResultado({ nudity: { erotica: 0.16 } }), ['contenido erótico']);
});

test('motivosDeResultado: caso real eiko_gyaru (hombros, vestido corto, manos) se aprueba', () => {
    const fotograma = {
        nudity: { sexual_activity: 0.01, sexual_display: 0.01, erotica: 0.02, very_suggestive: 0.04,
            suggestive: 0.09, mildly_suggestive: 0.62, suggestive_classes: { cleavage: 0.3 }, none: 0.3 },
        offensive: { prob: 0.21 },
        weapon: 0.01
    };
    assert.deepEqual(motivosDeResultado(fotograma), []);
});

test('umbralDeRuta: 15% general y 50% para ofensivo', () => {
    assert.equal(umbralDeRuta('weapon'), 0.15);
    assert.equal(umbralDeRuta('nudity.erotica'), 0.15);
    assert.equal(umbralDeRuta('offensive'), 0.5);
    assert.equal(umbralDeRuta('offensive.prob'), 0.5);
});

test('motivosDeResultado: exactamente 0.15 no rechaza (debe superarlo)', () => {
    assert.deepEqual(motivosDeResultado({ weapon: 0.15 }), []);
    assert.deepEqual(motivosDeResultado({ weapon: 0.14 }), []);
});

test('motivosDeResultado: detecta subclases de nudity y gore', () => {
    assert.deepEqual(motivosDeResultado({ nudity: { sexual_activity: 0.2 } }), ['actividad sexual explícita']);
    assert.deepEqual(motivosDeResultado({ nudity: { suggestive: 0.9 } }), ['contenido sexualmente sugerente']);
    assert.deepEqual(motivosDeResultado({ gore: { skull: 0.4 } }), ['contenido gore o explícito']);
});

test('motivosDeResultado: ignora none, context y sugerencias benignas', () => {
    assert.deepEqual(motivosDeResultado({ nudity: { none: 0.99, sexual_activity: 0.05 } }), []);
    assert.deepEqual(motivosDeResultado({ context: { sea: 0.9 }, nudity: { none: 0.9 } }), []);
});

test('motivosDeResultado: agrupa motivos únicos y tolera entradas vacías', () => {
    const motivos = motivosDeResultado({ nudity: { sexual_activity: 0.9, sexual_display: 0.9 } });
    assert.equal(motivos.length, 2);
    assert.deepEqual(motivosDeResultado({}), []);
    assert.deepEqual(motivosDeResultado(null), []);
    assert.deepEqual(motivosDeResultado('texto'), []);
});

test('fotogramasVideo: genera los 3 frames (10/50/90) de un video de Cloudinary', () => {
    const urls = fotogramasVideo('https://res.cloudinary.com/demo/video/upload/dog.mp4');
    assert.equal(urls.length, 3);
    assert.deepEqual(urls, [
        'https://res.cloudinary.com/demo/video/upload/so_10p,w_640,q_auto/dog.jpg',
        'https://res.cloudinary.com/demo/video/upload/so_50p,w_640,q_auto/dog.jpg',
        'https://res.cloudinary.com/demo/video/upload/so_90p,w_640,q_auto/dog.jpg'
    ]);
    assert.deepEqual(FOTOGRAMAS_VIDEO, [10, 50, 90]);
});

test('fotogramasVideo: vacío si la URL no permite fotogramas', () => {
    assert.deepEqual(fotogramasVideo('https://ejemplo.com/x.mp4'), []);
    assert.deepEqual(fotogramasVideo(null), []);
});

test('modelos: por defecto son los 7 del plan gratuito', () => {
    const previo = process.env.SIGHTENGINE_MODELOS;
    delete process.env.SIGHTENGINE_MODELOS;
    try {
        const lista = modelos();
        assert.equal(lista.length, 7);
        assert.deepEqual(lista, MODELOS_POR_DEFECTO.split(','));
        assert.ok(lista.includes('nudity-2.1'));
        assert.ok(lista.includes('violence'));
    } finally {
        if (previo !== undefined) process.env.SIGHTENGINE_MODELOS = previo;
    }
});

test('modelos: respeta SIGHTENGINE_MODELOS (espacios y vacíos)', () => {
    const previo = process.env.SIGHTENGINE_MODELOS;
    process.env.SIGHTENGINE_MODELOS = ' nudity-2.1 , alcohol ,, weapon ';
    try {
        assert.deepEqual(modelos(), ['nudity-2.1', 'alcohol', 'weapon']);
    } finally {
        if (previo === undefined) delete process.env.SIGHTENGINE_MODELOS;
        else process.env.SIGHTENGINE_MODELOS = previo;
    }
});

test('esLimiteDeUso: reconoce el tope diario del plan', () => {
    const { esLimiteDeUso } = require('../helpers/sightengine');
    assert.equal(esLimiteDeUso('Daily usage limit reached. You are under a Free plan.'), true);
    assert.equal(esLimiteDeUso('Request throttled'), false);
    assert.equal(esLimiteDeUso(''), false);
});

test('moderarContenido: el tope de uso en un fotograma no aprueba el video a medias', async () => {
    const { moderarContenido } = require('../helpers/sightengine');
    const previo = { fetch: global.fetch, user: process.env.SIGHTENGINE_API_USER, secret: process.env.SIGHTENGINE_API_SECRET };
    process.env.SIGHTENGINE_API_USER = 'u';
    process.env.SIGHTENGINE_API_SECRET = 's';
    let llamadas = 0;
    global.fetch = async () => {
        llamadas += 1;
        const cuerpo = llamadas === 1
            ? { status: 'success', weapon: 0.01 }
            : { status: 'failure', error: { message: 'Daily usage limit reached. You are under a Free plan.' } };
        return { status: llamadas === 1 ? 200 : 429, json: async () => cuerpo };
    };
    try {
        await assert.rejects(
            moderarContenido({ urlVideo: 'https://res.cloudinary.com/demo/video/upload/v1/carpeta/clip.mp4' }),
            (e) => e.codigo === 'SIGHTENGINE_ERROR' && e.limiteDeUso === true
        );
        assert.equal(llamadas, 2, 'se detiene en el primer fotograma que choca con el tope');
    } finally {
        global.fetch = previo.fetch;
        for (const [k, v] of [['SIGHTENGINE_API_USER', previo.user], ['SIGHTENGINE_API_SECRET', previo.secret]]) {
            if (v === undefined) delete process.env[k]; else process.env[k] = v;
        }
    }
});
