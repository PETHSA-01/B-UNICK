import { useEffect, useLayoutEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useAuth } from '../../context/AuthContext'
import { Notificaciones } from '../elementos_pequeños/Notificaciones'
import { PreferenciasFormulario } from '../Registro/PreferenciasFormulario'
import { Maquillajes } from '../Maquillajes/Maquillajes'

export const Inicio = () => {
  const { isAuthenticated, user, refreshUser } = useAuth()
  const notificationsRef = useRef(null)
  const [cerradoPreferencias, setCerradoPreferencias] = useState(false)

  // Cada vez que se entra al inicio (también al cerrar el detalle de un video)
  // se muestra desde arriba: el feed se vuelve a pedir con las 3 subculturas
  // preferidas recién calculadas y sus videos van primero. La restauración de
  // scroll del navegador queda en "manual" para que, al volver atrás, no
  // salte a la posición donde estaba la tarjeta.
  useLayoutEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
    window.scrollTo(0, 0)
  }, [])

  useEffect(() => {
    // Si la sesión cambió y ahora hay un usuario, permitir que el formulario
    // de preferencias vuelva a considerarse (solo se muestra una vez por sesión
    // mientras tengaPreferencias sea false; el cierre manual lo descarta).
    Promise.resolve().then(() => setCerradoPreferencias(false))
  }, [isAuthenticated, user?.tienePreferencias])

  // RQFN11-13: mostrar el formulario si hay sesión, aún sin preferencias,
  // y el usuario no lo cerró manualmente en esta visita.
  const mostrarPreferencias =
    isAuthenticated &&
    user?.tienePreferencias === false &&
    !cerradoPreferencias

  useEffect(() => {
    if (!isAuthenticated) return
    const flagKey = 'bienvenida_bunyk'
    const yaVisto = sessionStorage.getItem(flagKey) === 'true'
    if (yaVisto) return

    sessionStorage.setItem(flagKey, 'true')
    const nombre = user?.username || user?.email?.split('@')[0] || ''
    notificationsRef.current?.addNotification({
      title: 'Becky te ha mandado un mensaje',
      message: `¡Bienvenida a B-unick${nombre ? `, ${nombre}` : ''}! Cariño, tu cuenta está lista. Explora los maquillajes, la wiki y la comunidad.`,
      type: 'success',
      showGif: true
    })
  }, [isAuthenticated, user])

  const completarPreferencias = () => {
    setCerradoPreferencias(true)
    // Refresca el contexto desde `/api/me` para que `tienePreferencias === true`
    // y el formulario no reaparezca al navegar/recargar (el backend ya guardó).
    refreshUser()
  }

  return (
    <>
      {/* Feed de maquillajes como contenido principal del inicio */}
      <div className="maquillajes-fondo">
        <Maquillajes />
      </div>

      {mostrarPreferencias && (
        <PreferenciasFormulario
          onClose={() => setCerradoPreferencias(true)}
          onCompletado={completarPreferencias}
        />
      )}

      {/* Portalizado como en login/registro: así los avisos de autenticación
          quedan por encima del feed en vez de quedar atrapados en su contexto. */}
      {createPortal(<Notificaciones ref={notificationsRef} />, document.body)}
    </>
  )
}