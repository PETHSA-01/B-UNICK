// Estrella de "me gusta": la misma del detalle de video, única para todos los
// likes del sitio (videos, comentarios, conversaciones y perfil). Se dibuja
// en contorno; cuando ya hay like, cada pantalla la rellena desde su CSS
// (`fill: var(--color-acento2)`), igual que en el detalle de video.
export function IconoEstrella(props) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  )
}
