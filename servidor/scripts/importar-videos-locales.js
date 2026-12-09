// Importa videos que ya están en tu computadora como publicaciones de prueba,
// pasando por el mismo camino que la página Crear:
//
//   1. Sube cada .mp4 a Cloudinary (carpeta `bunick-importados`).
//   2. Lo modera con Sightengine (3 fotogramas: 10%, 50% y 90%) ANTES de
//      tocar la base. Si no pasa la moderación, no se publica. No hay forma de
//      saltarse este paso.
//   3. Lo inserta en `videos` como "Video Maquillajes", con la cultura y el
//      subestilo que salen del nombre de las carpetas.
//
// Estructura esperada (la que crean los comandos dl/ig/pin):
//   <base>/<Cultura>/<Subestilo>/<uploader>_<id>.mp4
//   p. ej. Contenido/Gyaru/Manba/yaru.samaa_7636194718690331917.mp4
//
// Los nombres de carpeta se comparan sin acentos, mayúsculas ni signos, así
// que "Gotico" = "Gótico", "Amuro_Amuraa" = "Amuro / Amuraa" y
// "Nu-Goth_y_Witchy_Goth" = "Nu-Goth y Witchy Goth".
//
// Archivos repetidos: si el mismo video está en dos carpetas (p. ej.
// Gotico/Gothic_Lolita y Lolita/Gothic_Lolita), se sube y modera UNA vez y se
// crea una publicación por carpeta. Volver a correr el script no duplica nada:
// salta los que ya están en la base con ese mismo subestilo.
//
// Uso (desde servidor/, con el .env apuntando a la base que quieras llenar):
//   node scripts/importar-videos-locales.js --base <ruta> <Cultura/Subestilo> [...]
//       Solo muestra qué haría (simulación). No sube ni escribe nada.
//   node scripts/importar-videos-locales.js --base <ruta> --todas
//       Igual, con todas las carpetas Cultura/Subestilo que haya en <base>.
//   ... --ejecutar
//       Sube, modera e inserta.
//   ... --usuario <id|nombre_usuario>
//       Dueño de las publicaciones (por defecto el 11, meow).
//   ... --reintentar-rechazados
//       Vuelve a moderar los videos que ya rechazó Sightengine (por defecto se
//       saltan, porque cada intento gasta operaciones del plan).
//   ... --solo-subir --ejecutar
//       Sube y modera, pero NO inserta en la base: deja el listado de enlaces
//       (CSV) y un archivo SQL con los INSERT de los videos aprobados, para
//       crear los registros en otra base (p. ej. la de producción). El SQL
//       busca cultura, subestilo y dueño por nombre, así que no depende de los
//       ids de la base local, y no duplica si se ejecuta dos veces.
//   ... --solo-cloudinary --ejecutar
//       Solo sube los archivos a Cloudinary y deja el listado de enlaces. No
//       modera ni escribe en la base, así que no gasta operaciones de
//       Sightengine; esos videos se moderan después, al correr --solo-subir o
//       el modo normal (Cloudinary reconoce el archivo y no lo vuelve a subir).
//   ... --salida <carpeta>
//       Dónde se escriben listado-importados.csv e insertar-importados.sql
//       (por defecto, esta misma carpeta scripts/).
//
// Con --ejecutar siempre se escribe listado-importados.csv con un renglón por
// archivo: carpeta, enlace de Cloudinary, proporción, resultado de la
// moderación y, si se insertó, el id del video.
//   node scripts/importar-videos-locales.js --limpiar [--ejecutar]
//       Borra de la base las publicaciones creadas por este script (las que
//       apuntan a la carpeta `bunick-importados` de Cloudinary). Los archivos
//       de Cloudinary se conservan.
//
// Las características físicas objetivo (obligatorias en Crear) se toman del
// perfil del dueño, igual que el interruptor "Usar características
// personales" de Crear. La descripción da crédito al creador original.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CARPETA_CLOUDINARY = 'bunick-importados';
const USUARIO_POR_DEFECTO = 11;
const PROPORCIONES = [['1:1', 1], ['4:5', 0.8], ['3:4', 0.75], ['2:3', 2 / 3], ['5:4', 1.25], ['9:16', 9 / 16]];
const EXT_VIDEO = new Set(['.mp4', '.mov', '.webm', '.m4v']);
const EXT_IMAGEN = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
// Videos que Sightengine ya rechazó: se recuerdan para no volver a gastar
// operaciones del plan moderándolos en cada corrida.
const ARCHIVO_RECHAZADOS = path.join(__dirname, '.importar-rechazados.json');
// Videos que Sightengine ya aprobó (con su enlace): con --solo-subir no se
// insertan en la base, así que sin este registro cada corrida volvería a
// moderarlos y gastaría operaciones del plan.
const ARCHIVO_APROBADOS = path.join(__dirname, '.importar-aprobados.json');
const NOMBRE_LISTADO = 'listado-importados.csv';
const NOMBRE_SQL = 'insertar-importados.sql';

function leerRechazados(archivo = ARCHIVO_RECHAZADOS) {
    try {
        return JSON.parse(fs.readFileSync(archivo, 'utf8'));
    } catch (e) {
        return {};
    }
}

function guardarRechazados(datos, archivo = ARCHIVO_RECHAZADOS) {
    fs.writeFileSync(archivo, `${JSON.stringify(datos, null, 2)}\n`);
}

// Texto literal para MySQL entre comillas simples.
function sqlTexto(valor) {
    return `'${String(valor ?? '').replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function csvCampo(valor) {
    const texto = String(valor ?? '');
    return /[",\n\r]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

const COLUMNAS_LISTADO = ['archivo', 'cultura', 'subestilo', 'url', 'proporcion', 'moderacion', 'motivos', 'video_id', 'descripcion'];

// CSV con BOM para que Excel respete los acentos.
function generarCsv(filas) {
    const lineas = [COLUMNAS_LISTADO.join(',')];
    for (const f of filas) lineas.push(COLUMNAS_LISTADO.map((c) => csvCampo(f[c])).join(','));
    return `﻿${lineas.join('\n')}\n`;
}

// Un INSERT por video aprobado. Busca cultura, subestilo y dueño por nombre
// (no por id) y no inserta si ya hay un video con ese enlace en ese subestilo.
function generarSql(filas, nombreUsuario) {
    const aprobados = filas.filter((f) => f.moderacion === 'aprobado' && f.url);
    const partes = [
        '-- Generado por servidor/scripts/importar-videos-locales.js.',
        '-- Solo contiene videos que pasaron la moderación de Sightengine.',
        `-- Dueño: ${nombreUsuario}. Videos: ${aprobados.length}.`,
        ''
    ];
    for (const f of aprobados) {
        partes.push(
            `-- ${f.archivo}`,
            'INSERT INTO videos (usuario_id, categoria_contenido, cultura_id, subcultura_id, url_video,',
            '                    descripcion, rango_edad, proporcion, caracteristicasfisicas)',
            `SELECT u.id, 'Video Maquillajes', c.id, s.id, ${sqlTexto(f.url)},`,
            `       ${sqlTexto(f.descripcion)}, '18-24', ${sqlTexto(f.proporcion)},`,
            '       COALESCE(u.caracteristicas_id, (SELECT MIN(id) FROM caracteristicas_fisicas))',
            'FROM usuarios u',
            `JOIN culturas_estilos c ON c.nombre = ${sqlTexto(f.cultura)}`,
            `JOIN subculturas_estilos s ON s.cultura_id = c.id AND s.nombre = ${sqlTexto(f.subestilo)}`,
            `WHERE u.nombre_usuario = ${sqlTexto(nombreUsuario)}`,
            `  AND NOT EXISTS (SELECT 1 FROM videos v WHERE v.url_video = ${sqlTexto(f.url)} AND v.subcultura_id = s.id);`,
            ''
        );
    }
    return `${partes.join('\n')}`;
}

// "Gótico romántico" / "Gotico_romantico" -> "goticoromantico"
function normalizar(texto) {
    return String(texto || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');
}

// Origen del archivo según el nombre que dejan los comandos de descarga:
//   TikTok     uploader_7636194718690331917.mp4   (id numérico largo)
//   Instagram  uploader_DgcnyRxyP2A.mp4           (código de 11 caracteres)
//   Pinterest  pinterest_349310514873408940[_…].mp4 (gallery-dl)
function datosDelNombre(archivo) {
    const base = path.basename(archivo, path.extname(archivo));
    const pin = base.match(/^pinterest_(\d+)/i);
    if (pin) return { red: 'Pinterest', uploader: null, idOriginal: pin[1] };
    const tiktok = base.match(/^(.*)_(\d{15,})$/);
    if (tiktok) return { red: 'TikTok', uploader: tiktok[1], idOriginal: tiktok[2] };
    const insta = base.match(/^(.*)_([A-Za-z0-9_-]{11})$/);
    if (insta) return { red: 'Instagram', uploader: insta[1], idOriginal: insta[2] };
    return { red: null, uploader: base, idOriginal: '' };
}

// Proporción permitida más cercana al ancho/alto real del video.
function proporcionMasCercana(ancho, alto) {
    if (!ancho || !alto) return '9:16';
    const r = ancho / alto;
    return PROPORCIONES.reduce((mejor, p) => (Math.abs(p[1] - r) < Math.abs(mejor[1] - r) ? p : mejor))[0];
}

function descripcionConCredito(rutaArchivo) {
    const { red, uploader, idOriginal } = datosDelNombre(rutaArchivo);
    if (red === 'Pinterest') return `Video de prueba. Créditos: Pinterest (pin ${idOriginal}).`;
    if (red) return `Video de prueba. Créditos: @${uploader} (${red}).`;
    return `Video de prueba. Créditos: ${uploader}.`;
}

// Todas las carpetas <Cultura>/<Subestilo> que hay bajo <base> (para --todas).
function todasLasCarpetas(base) {
    const salida = [];
    for (const cultura of fs.readdirSync(base).sort()) {
        const dirCultura = path.join(base, cultura);
        if (!fs.statSync(dirCultura).isDirectory()) continue;
        for (const sub of fs.readdirSync(dirCultura).sort()) {
            if (fs.statSync(path.join(dirCultura, sub)).isDirectory()) salida.push(`${cultura}/${sub}`);
        }
    }
    return salida;
}

// Recorre <base>/<Cultura>/<Subestilo> y devuelve los archivos encontrados.
function listarArchivos(base, carpetas) {
    const salida = [];
    for (const rel of carpetas) {
        const partes = rel.split(/[\\/]/).filter(Boolean);
        if (partes.length !== 2) {
            salida.push({ rel, error: 'Debe tener la forma Cultura/Subestilo.' });
            continue;
        }
        const dir = path.join(base, ...partes);
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
            salida.push({ rel, error: `No existe la carpeta ${dir}` });
            continue;
        }
        for (const nombre of fs.readdirSync(dir).sort()) {
            const ruta = path.join(dir, nombre);
            if (!fs.statSync(ruta).isFile()) continue;
            const ext = path.extname(nombre).toLowerCase();
            const tipo = EXT_VIDEO.has(ext) ? 'video' : EXT_IMAGEN.has(ext) ? 'imagen' : null;
            if (!tipo) continue;
            salida.push({ rel, cultura: partes[0], subestilo: partes[1], ruta, tipo });
        }
    }
    return salida;
}

// Busca cultura y subestilo por nombre normalizado. Devuelve los ids o un error.
function resolverEstilo(catalogo, culturaCarpeta, subestiloCarpeta) {
    const cultura = catalogo.culturas.find((c) => normalizar(c.nombre) === normalizar(culturaCarpeta));
    if (!cultura) return { error: `No hay una cultura llamada "${culturaCarpeta}".` };
    const sub = catalogo.subculturas.find(
        (s) => Number(s.cultura_id) === Number(cultura.id) && normalizar(s.nombre) === normalizar(subestiloCarpeta)
    );
    if (!sub) return { error: `"${subestiloCarpeta}" no es un subestilo de ${cultura.nombre}.` };
    return { culturaId: Number(cultura.id), culturaNombre: cultura.nombre, subculturaId: Number(sub.id), subculturaNombre: sub.nombre };
}

// Huella del archivo: el mismo video en dos carpetas comparte public_id.
function huella(ruta) {
    return crypto.createHash('sha1').update(fs.readFileSync(ruta)).digest('hex').slice(0, 16);
}

async function cargarCatalogo(conexion) {
    const [culturas] = await conexion.execute('SELECT id, nombre FROM culturas_estilos');
    const [subculturas] = await conexion.execute('SELECT id, cultura_id, nombre FROM subculturas_estilos');
    return { culturas, subculturas };
}

async function resolverUsuario(conexion, valor) {
    const porId = /^\d+$/.test(String(valor));
    const [filas] = await conexion.execute(
        `SELECT u.id, u.nombre_usuario, cf.forma_ojos, cf.tipo_nariz, cf.tipo_labios, cf.tipo_rostro,
                cf.color_piel, cf.tipo_piel
         FROM usuarios u LEFT JOIN caracteristicas_fisicas cf ON cf.id = u.caracteristicas_id
         WHERE ${porId ? 'u.id = ?' : 'u.nombre_usuario = ?'} LIMIT 1`,
        [porId ? Number(valor) : String(valor)]
    );
    return filas[0] || null;
}

async function idCaracteristicas(conexion, usuario) {
    const claves = ['forma_ojos', 'tipo_nariz', 'tipo_labios', 'tipo_rostro', 'color_piel', 'tipo_piel'];
    if (claves.every((c) => usuario[c])) {
        const [filas] = await conexion.execute(
            `SELECT id FROM caracteristicas_fisicas
             WHERE forma_ojos = ? AND tipo_nariz = ? AND tipo_labios = ?
               AND tipo_rostro = ? AND color_piel = ? AND tipo_piel = ? LIMIT 1`,
            claves.map((c) => usuario[c])
        );
        if (filas[0]) return Number(filas[0].id);
    }
    const [cualquiera] = await conexion.execute('SELECT id FROM caracteristicas_fisicas ORDER BY id ASC LIMIT 1');
    return cualquiera[0] ? Number(cualquiera[0].id) : null;
}

// Sube (o reutiliza) el video en Cloudinary. Con overwrite:false, si el
// public_id ya existe Cloudinary devuelve el asset existente sin re-subirlo.
async function subirVideo(cloudinary, ruta, publicId) {
    const r = await cloudinary.uploader.upload(ruta, {
        resource_type: 'video',
        folder: CARPETA_CLOUDINARY,
        public_id: publicId,
        overwrite: false,
        unique_filename: false
    });
    return { url: r.secure_url, ancho: r.width, alto: r.height, bytes: r.bytes };
}

async function insertarVideo(conexion, datos) {
    await conexion.beginTransaction();
    try {
        const [ins] = await conexion.execute(
            `INSERT INTO videos
             (usuario_id, categoria_contenido, cultura_id, subcultura_id, url_video,
              descripcion, rango_edad, proporcion, caracteristicasfisicas)
             VALUES (?, 'Video Maquillajes', ?, ?, ?, ?, '18-24', ?, ?)`,
            [datos.usuarioId, datos.culturaId, datos.subculturaId, datos.url,
                datos.descripcion, datos.proporcion, datos.caracteristicasId]
        );
        await conexion.commit();
        return ins.insertId;
    } catch (e) {
        await conexion.rollback();
        throw e;
    }
}

// Proceso principal. `deps` permite probarlo sin red ni base real.
async function importar({
    base, carpetas, usuario: usuarioArg, ejecutar, reintentarRechazados = false,
    soloSubir = false, soloCloudinary = false, salida = __dirname, log = console.log
}, deps) {
    const { conexion, cloudinary, moderarContenido } = deps;
    const archivoRechazados = deps.archivoRechazados || ARCHIVO_RECHAZADOS;
    const archivoAprobados = deps.archivoAprobados || ARCHIVO_APROBADOS;
    const escribir = deps.escribirArchivo || ((ruta, texto) => fs.writeFileSync(ruta, texto));
    const rechazados = leerRechazados(archivoRechazados);
    const aprobados = leerRechazados(archivoAprobados);
    const resumen = { publicados: 0, yaExistian: 0, rechazados: 0, errores: 0, omitidos: 0 };
    const filas = []; // renglones del listado
    // El listado se reescribe tras cada video: si la corrida se corta (Ctrl+C,
    // tope del plan), lo ya subido queda registrado.
    const volcarListado = () => {
        if (!ejecutar || filas.length === 0) return;
        escribir(path.join(salida, NOMBRE_LISTADO), generarCsv(filas));
        if (soloSubir && !soloCloudinary) escribir(path.join(salida, NOMBRE_SQL), generarSql(filas, usuario.nombre_usuario));
    };
    const agregarFila = (f) => {
        filas.push(f);
        volcarListado();
    };

    const usuario = await resolverUsuario(conexion, usuarioArg ?? USUARIO_POR_DEFECTO);
    if (!usuario) throw new Error(`No existe el usuario "${usuarioArg ?? USUARIO_POR_DEFECTO}".`);
    const caracteristicasId = await idCaracteristicas(conexion, usuario);
    const catalogo = await cargarCatalogo(conexion);
    const modo = !ejecutar
        ? 'simulación (agrega --ejecutar para publicar)'
        : soloCloudinary ? 'SOLO CLOUDINARY (sin moderar ni escribir en la base)'
            : soloSubir ? 'SOLO SUBIR (sin escribir en la base)' : 'EJECUTAR';
    log(`Dueño: ${usuario.nombre_usuario} (id ${usuario.id}) · modo: ${modo}`);

    const archivos = listarArchivos(base, carpetas);
    const subidas = new Map(); // huella -> { url, proporcion, moderacion }

    for (const a of archivos) {
        if (a.error) {
            log(`✗ ${a.rel}: ${a.error}`);
            resumen.errores += 1;
            continue;
        }
        const nombre = `${a.rel}/${path.basename(a.ruta)}`;
        if (a.tipo !== 'video') {
            log(`– ${nombre}: es una imagen; Crear solo acepta imágenes como galería de un tutorial, se omite.`);
            resumen.omitidos += 1;
            continue;
        }
        const estilo = resolverEstilo(catalogo, a.cultura, a.subestilo);
        if (estilo.error) {
            log(`✗ ${nombre}: ${estilo.error}`);
            resumen.errores += 1;
            continue;
        }
        const id = huella(a.ruta);
        const publicId = `v_${id}`;
        const fila = {
            archivo: nombre,
            cultura: estilo.culturaNombre,
            subestilo: estilo.subculturaNombre,
            url: '',
            proporcion: '',
            moderacion: '',
            motivos: '',
            video_id: '',
            descripcion: descripcionConCredito(a.ruta)
        };

        const [existentes] = await conexion.execute(
            'SELECT id, url_video, proporcion FROM videos WHERE url_video LIKE ? AND subcultura_id = ? LIMIT 1',
            [`%/${CARPETA_CLOUDINARY}/${publicId}.%`, estilo.subculturaId]
        );
        if (existentes[0]) {
            // Ya pasó la moderación cuando se insertó: entra al listado sin
            // volver a gastar operaciones de Sightengine.
            log(`= ${nombre}: ya está publicado (video ${existentes[0].id}) en ${estilo.culturaNombre} › ${estilo.subculturaNombre}.`);
            agregarFila({ ...fila, url: existentes[0].url_video, proporcion: existentes[0].proporcion, moderacion: 'aprobado', video_id: existentes[0].id });
            resumen.yaExistian += 1;
            continue;
        }
        if (soloCloudinary) {
            // Solo sube: sin moderar ni tocar la base. No gasta operaciones de
            // Sightengine; la moderación ocurre después, al crear el registro.
            if (!ejecutar) {
                const repetido = subidas.has(id) ? ' (mismo archivo que otro de la lista: se sube una vez)' : '';
                subidas.set(id, {});
                log(`→ ${nombre} se subiría a Cloudinary${repetido}`);
                resumen.publicados += 1;
                continue;
            }
            try {
                if (!subidas.has(id)) {
                    const subida = await subirVideo(cloudinary, a.ruta, publicId);
                    subidas.set(id, { ...subida, proporcion: proporcionMasCercana(subida.ancho, subida.alto) });
                }
                const s = subidas.get(id);
                log(`✓ ${nombre} → ${s.url} (${s.proporcion})`);
                agregarFila({ ...fila, url: s.url, proporcion: s.proporcion, moderacion: 'sin moderar' });
                resumen.publicados += 1;
            } catch (e) {
                log(`✗ ${nombre}: ${e.message || e}`);
                resumen.errores += 1;
            }
            continue;
        }
        const previo = rechazados[id];
        if (previo && !reintentarRechazados) {
            log(`✗ ${nombre}: ya lo rechazó Sightengine el ${previo.fecha.slice(0, 10)} (${previo.motivos.join(', ')}). Se omite; usa --reintentar-rechazados para moderarlo otra vez.`);
            resumen.rechazados += 1;
            continue;
        }
        if (!ejecutar) {
            const repetido = subidas.has(id) ? ' (mismo archivo que otro de la lista: se sube una vez)' : '';
            subidas.set(id, {});
            log(`→ ${nombre} → ${estilo.culturaNombre} › ${estilo.subculturaNombre}${repetido}`);
            resumen.publicados += 1;
            continue;
        }

        try {
            if (!subidas.has(id) && aprobados[id]?.url) {
                const previoOk = aprobados[id];
                subidas.set(id, { url: previoOk.url, proporcion: previoOk.proporcion, moderacion: { aprobado: true, motivos: [] } });
            }
            if (!subidas.has(id)) {
                const subida = await subirVideo(cloudinary, a.ruta, publicId);
                const moderacion = await moderarContenido({ urlVideo: subida.url, imagenes: [] });
                const proporcion = proporcionMasCercana(subida.ancho, subida.alto);
                subidas.set(id, { ...subida, proporcion, moderacion });
                if (moderacion.aprobado) {
                    aprobados[id] = { archivo: nombre, url: subida.url, proporcion, fecha: new Date().toISOString() };
                    guardarRechazados(aprobados, archivoAprobados);
                }
            }
            const s = subidas.get(id);
            fila.url = s.url;
            fila.proporcion = s.proporcion;
            if (!s.moderacion.aprobado) {
                if (!rechazados[id]) {
                    rechazados[id] = { archivo: nombre, motivos: s.moderacion.motivos, fecha: new Date().toISOString() };
                    guardarRechazados(rechazados, archivoRechazados);
                }
                log(`✗ ${nombre}: no pasó la moderación (${s.moderacion.motivos.join(', ')}). No se publica.`);
                agregarFila({ ...fila, moderacion: 'rechazado', motivos: s.moderacion.motivos.join('; ') });
                resumen.rechazados += 1;
                continue;
            }
            if (rechazados[id]) {
                delete rechazados[id];
                guardarRechazados(rechazados, archivoRechazados);
            }
            if (soloSubir) {
                log(`✓ ${nombre} → ${s.url} (${s.proporcion}), listo para ${estilo.culturaNombre} › ${estilo.subculturaNombre}`);
                agregarFila({ ...fila, moderacion: 'aprobado' });
                resumen.publicados += 1;
                continue;
            }
            const videoId = await insertarVideo(conexion, {
                usuarioId: usuario.id,
                culturaId: estilo.culturaId,
                subculturaId: estilo.subculturaId,
                url: s.url,
                descripcion: descripcionConCredito(a.ruta),
                proporcion: s.proporcion,
                caracteristicasId
            });
            log(`✓ ${nombre} → video ${videoId} en ${estilo.culturaNombre} › ${estilo.subculturaNombre} (${s.proporcion})`);
            agregarFila({ ...fila, moderacion: 'aprobado', video_id: videoId });
            resumen.publicados += 1;
        } catch (e) {
            const detalle = e.codigo ? `${e.codigo}: ${e.message}` : (e.message || String(e));
            log(`✗ ${nombre}: ${detalle}`);
            resumen.errores += 1;
            if (e.codigo === 'SIGHTENGINE_NO_CONFIGURADO') break;
            if (e.limiteDeUso) {
                log('\nSightengine llegó al tope de uso del plan gratuito. Se detiene aquí: vuelve a correr el mismo comando cuando se renueve (lo ya aprobado no se vuelve a moderar).');
                break;
            }
        }
    }

    const etiqueta = !ejecutar ? (soloCloudinary ? 'por subir' : 'por publicar')
        : soloCloudinary ? 'subidos a Cloudinary' : soloSubir ? 'subidos y aprobados' : 'publicados';
    log(`\nResumen: ${resumen.publicados} ${etiqueta}, ${resumen.yaExistian} ya existían, ` +
        `${resumen.rechazados} rechazados por moderación, ${resumen.omitidos} omitidos, ${resumen.errores} con error.`);

    if (ejecutar && filas.length) {
        volcarListado();
        const rutaCsv = path.join(salida, NOMBRE_LISTADO);
        log(`Listado de enlaces: ${rutaCsv}`);
        if (soloSubir && !soloCloudinary) {
            const rutaSql = path.join(salida, NOMBRE_SQL);
            log(`INSERT para la base: ${rutaSql} (${filas.filter((f) => f.moderacion === 'aprobado').length} videos aprobados)`);
        }
    }
    resumen.filas = filas;
    return resumen;
}

// Borra las publicaciones creadas por este script (mismo orden que DELETE /videos/:id).
async function limpiar({ ejecutar, log = console.log }, { conexion }) {
    const [filas] = await conexion.execute(
        'SELECT id FROM videos WHERE url_video LIKE ?',
        [`%/${CARPETA_CLOUDINARY}/%`]
    );
    const ids = filas.map((f) => Number(f.id));
    log(`${ids.length} publicaciones importadas${ids.length ? `: ${ids.join(', ')}` : ''}.`);
    if (!ejecutar || ids.length === 0) {
        if (ids.length) log('Simulación: agrega --ejecutar para borrarlas.');
        return ids.length;
    }
    const tablas = ['votos_video', 'videos_vistos', 'videos_guardados', 'videos_compartidos', 'likes_video',
        'imagenes_video', 'pasos_maquillaje', 'etiquetas_video', 'notificaciones'];
    for (const id of ids) {
        await conexion.beginTransaction();
        try {
            await conexion.execute('DELETE FROM likes_comentario WHERE comentario_id IN (SELECT id FROM (SELECT id FROM comentarios WHERE video_id = ?) c)', [id]);
            await conexion.execute('UPDATE comentarios SET comentario_padre_id = NULL WHERE video_id = ?', [id]);
            await conexion.execute('DELETE FROM comentarios WHERE video_id = ?', [id]);
            await conexion.execute('DELETE FROM voto_razones WHERE voto_id IN (SELECT id FROM (SELECT id FROM votos_video WHERE video_id = ?) v)', [id]);
            for (const t of tablas) await conexion.execute(`DELETE FROM ${t} WHERE video_id = ?`, [id]);
            await conexion.execute('DELETE FROM videos WHERE id = ?', [id]);
            await conexion.commit();
        } catch (e) {
            await conexion.rollback();
            throw e;
        }
    }
    log(`Borradas ${ids.length}. Los archivos siguen en Cloudinary (${CARPETA_CLOUDINARY}).`);
    return ids.length;
}

function leerArgumentos(argv) {
    const args = { carpetas: [], ejecutar: false, limpiar: false };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        if (a === '--ejecutar') args.ejecutar = true;
        else if (a === '--limpiar') args.limpiar = true;
        else if (a === '--todas') args.todas = true;
        else if (a === '--reintentar-rechazados') args.reintentarRechazados = true;
        else if (a === '--solo-subir') args.soloSubir = true;
        else if (a === '--solo-cloudinary') args.soloCloudinary = true;
        else if (a === '--salida') args.salida = path.resolve(argv[++i]);
        else if (a === '--base') args.base = argv[++i];
        else if (a === '--usuario') args.usuario = argv[++i];
        else args.carpetas.push(a);
    }
    return args;
}

async function main() {
    require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
    const args = leerArgumentos(process.argv.slice(2));
    const mysql = require('mysql2/promise');
    const { opcionesConexionMysql, describirConexionMysql } = require('../DB/config');
    const opciones = opcionesConexionMysql();
    console.log(`Base de datos: ${describirConexionMysql(opciones)}`);
    const conexion = await mysql.createConnection(opciones);
    try {
        if (args.limpiar) {
            await limpiar(args, { conexion });
            return;
        }
        if (args.base && args.todas) args.carpetas = todasLasCarpetas(args.base);
        if (!args.base || args.carpetas.length === 0) {
            console.error('Uso: node scripts/importar-videos-locales.js --base <ruta> (<Cultura/Subestilo> [...] | --todas) [--ejecutar] [--solo-subir | --solo-cloudinary] [--salida <carpeta>] [--usuario <id>]');
            process.exitCode = 1;
            return;
        }
        const { cloudinary } = require('../helpers/cloudinary');
        const { moderarContenido } = require('../helpers/sightengine');
        await importar(args, { conexion, cloudinary, moderarContenido });
    } finally {
        await conexion.end();
    }
}

if (require.main === module) {
    main().catch((e) => {
        console.error(e.message || e);
        process.exitCode = 1;
    });
}

module.exports = {
    todasLasCarpetas, normalizar, datosDelNombre, descripcionConCredito, proporcionMasCercana, resolverEstilo,
    listarArchivos, importar, limpiar, leerArgumentos, generarCsv, generarSql, sqlTexto
};
