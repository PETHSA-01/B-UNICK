// Fórmulas de las gráficas de estadísticas de un video propio (DER, apartado
// "Estadísticas del video"; revisión 2026-12).
//
//   V(t) = r · t   vistas en el tiempo   (r = vistas por día)
//   L(t) = k · t   likes en el tiempo    (k = likes por día)
//
// t es el tiempo desde la publicación, en días. La tasa sale de los totales
// actuales entre los días que el video lleva en el sistema:
//   r = vistasTotales / díasEnElSistema,  k = likesTotales / díasEnElSistema
// así que V(díasEnElSistema) devuelve exactamente las vistas de hoy, y los
// puntos posteriores a hoy son una proyección del mismo ritmo.
//
// La unidad del eje depende del tiempo que el video lleva en la plataforma:
//   1 día  – 1 semana  → eje de 7 días
//   1 semana – 1 mes   → eje de 28 días
//   1 mes  – 24 meses  → eje de 12 meses
//   2 años – 5 años    → eje de 5 años
//   más de 5 años      → eje de X años (X = años redondeados hacia arriba)
// Si el eje se queda corto (p. ej. un video de 20 meses en un eje de 12), cada
// marca abarca varias unidades para que hoy siempre quede dentro del eje.

export const DIAS_POR_MES = 30.44
export const DIAS_POR_AÑO = 365.25

export function escalaTiempo(diasEnElSistema) {
  const dias = Math.max(0, Number(diasEnElSistema) || 0)
  let marcas
  let diasPorUnidad
  let unidad
  if (dias <= 7) {
    marcas = 7; diasPorUnidad = 1; unidad = 'día'
  } else if (dias <= 31) {
    marcas = 28; diasPorUnidad = 1; unidad = 'día'
  } else if (dias <= 24 * DIAS_POR_MES) {
    marcas = 12; diasPorUnidad = DIAS_POR_MES; unidad = 'mes'
  } else if (dias <= 5 * DIAS_POR_AÑO) {
    marcas = 5; diasPorUnidad = DIAS_POR_AÑO; unidad = 'año'
  } else {
    marcas = Math.ceil(dias / DIAS_POR_AÑO); diasPorUnidad = DIAS_POR_AÑO; unidad = 'año'
  }
  // Unidades por marca: 1, salvo que el eje no alcance a cubrir hoy.
  const unidadesPorMarca = Math.max(1, Math.ceil(dias / (marcas * diasPorUnidad)))
  return { marcas, unidad, diasPorUnidad, unidadesPorMarca, dias }
}

function plural(unidad, n) {
  if (n === 1) return unidad
  return unidad === 'mes' ? 'meses' : `${unidad}s`
}

// Serie lineal f(t) = tasa · t evaluada en cada marca del eje.
// Devuelve { tasa, escala, puntos: [{ t, valor, etiqueta, proyectado }] }.
export function serieLineal(total, diasEnElSistema) {
  const escala = escalaTiempo(diasEnElSistema)
  const totalNum = Math.max(0, Number(total) || 0)
  // Un video publicado hoy lleva 0 días: se toma 1 para no dividir entre 0.
  const tasa = totalNum / Math.max(1, escala.dias)
  const puntos = []
  for (let i = 1; i <= escala.marcas; i += 1) {
    const unidades = i * escala.unidadesPorMarca
    const t = unidades * escala.diasPorUnidad
    puntos.push({
      t,
      valor: Math.round(tasa * t),
      etiqueta: `${unidades} ${plural(escala.unidad, unidades)}`,
      etiquetaCorta: `${unidades}${escala.unidad === 'día' ? 'd' : escala.unidad === 'mes' ? 'm' : 'a'}`,
      // Lo que cae después de hoy es proyección del ritmo actual.
      proyectado: t > Math.max(1, escala.dias)
    })
  }
  return { tasa, escala, puntos }
}

// Reparto de votos para la barra de semejanza: porcentaje a favor sobre el
// total, OF / (OF + OC) · 100 (misma fórmula que calcularSemejanza en el
// servidor). Con 0 votos devuelve null.
export function repartoVotos(favor, contra) {
  const of = Math.max(0, Number(favor) || 0)
  const oc = Math.max(0, Number(contra) || 0)
  const total = of + oc
  if (total === 0) return null
  return { favor: of, contra: oc, total, porcentajeFavor: Math.round((of / total) * 100) }
}

// ── Ayudas de presentación para las gráficas de V(t) y L(t) ──

const NOMBRE_UNIDAD = { día: ['día', 'días'], mes: ['mes', 'meses'], año: ['año', 'años'] }

// "Meses desde la publicación", "Días desde…" o "Años desde…".
export function tituloEje(escala) {
  const plural = NOMBRE_UNIDAD[escala.unidad][1]
  return `${plural.charAt(0).toUpperCase()}${plural.slice(1)} desde la publicación`
}

// "al cumplir cada mes" / "cada 2 meses" / "cada día"
export function cadaUnidad(escala) {
  const [singular, plural] = NOMBRE_UNIDAD[escala.unidad]
  return escala.unidadesPorMarca > 1 ? `cada ${escala.unidadesPorMarca} ${plural}` : `cada ${singular}`
}

// Etiqueta larga de la última marca: "12 meses", "7 días", "5 años".
export function etiquetaUltima(serie) {
  return serie.puntos[serie.puntos.length - 1]?.etiqueta ?? ''
}

// Eje vertical con números redondos: máximo "bonito" y 4 divisiones.
export function ejeVertical(maximo, divisiones = 4) {
  const max = Math.max(0, Number(maximo) || 0)
  if (max === 0) return { max: divisiones, marcas: [...Array(divisiones + 1)].map((_, i) => i) }
  const crudo = max / divisiones
  const potencia = 10 ** Math.floor(Math.log10(crudo))
  // Son conteos (vistas, likes): el paso nunca baja de 1.
  const paso = Math.max(1, [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * potencia).find((p) => p >= crudo))
  const tope = paso * divisiones
  return { max: tope, marcas: [...Array(divisiones + 1)].map((_, i) => Math.round(paso * i)) }
}

// Posición horizontal de "Hoy" (0–100 %) sobre columnas de igual ancho, con
// el centro de la columna i en ((i − 0,5) / N). Si hoy queda antes de la
// primera marca, la línea se dibuja proporcionalmente dentro de la primera
// columna; si queda después de la última, se ancla al final.
export function posicionHoy(serie) {
  const { escala, puntos } = serie
  const n = puntos.length
  if (!n) return 0
  const diasPorMarca = escala.unidadesPorMarca * escala.diasPorUnidad
  const enMarcas = escala.dias / diasPorMarca
  const pos = enMarcas < 1 ? (enMarcas * 0.5) / n : (enMarcas - 0.5) / n
  return Math.min(100, Math.max(0, pos * 100))
}
