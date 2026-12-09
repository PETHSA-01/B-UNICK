// Extracto de un texto para las miniaturas (tarjeta de Conversaciones, que
// también usa la pestaña Chats del Perfil). Muestra como máximo `max`
// caracteres; si el original es más largo, termina en puntos suspensivos.
// Los espacios y saltos de línea seguidos cuentan como uno solo, para que
// el límite se mida sobre lo que realmente se ve.
export const MAX_CARACTERES_PREVIEW = 200

export function recortarTexto(texto, max = MAX_CARACTERES_PREVIEW) {
  const limpio = String(texto ?? '').replace(/\s+/g, ' ').trim()
  if (limpio.length <= max) return limpio
  return `${limpio.slice(0, max).trimEnd()}...`
}
