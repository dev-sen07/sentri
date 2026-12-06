/**
 * Paso de la lista a la página del examen (/examen/[tipo]/[id]).
 *
 * La página muestra primero la sala de espera. Al empezar el examen deja una
 * marca en sessionStorage: si recarga con el examen en curso, vuelve directo a
 * las preguntas (y el servidor lo cobra como salida).
 */

export type TipoExamen = 'recuperacion' | 'liberacion'

const clave = (id: string) => `sentri:examen:${id}`

export const rutaExamen = (tipo: TipoExamen, id: string) => `/examen/${tipo}/${id}`
export const rutaLista = (tipo: TipoExamen) => `/${tipo}`

export function marcarConfirmado(id: string) {
  try {
    sessionStorage.setItem(clave(id), '1')
  } catch {
    // Sin almacenamiento: la página del examen pedirá confirmar otra vez.
  }
}

export function estaConfirmado(id: string): boolean {
  try {
    return sessionStorage.getItem(clave(id)) === '1'
  } catch {
    return false
  }
}

export function borrarConfirmado(id: string) {
  try {
    sessionStorage.removeItem(clave(id))
  } catch {
    // Nada que borrar.
  }
}

let editorPrecargado = false

/**
 * Descarga el editor de código (Monaco) de antemano: cuando aparezca la primera
 * pregunta con código ya está listo y no se ve el texto plano mientras carga.
 */
export function precargarEditor() {
  if (editorPrecargado || typeof window === 'undefined') return
  editorPrecargado = true
  import('@monaco-editor/react')
    .then(({ loader }) => loader.init())
    .catch(() => {
      // Sin conexión al CDN: los bloques se ven en texto plano.
      editorPrecargado = false
    })
}
