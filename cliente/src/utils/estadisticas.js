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
