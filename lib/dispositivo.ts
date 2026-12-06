/**
 * Identificación del dispositivo para el examen de liberación.
 *
 * - token: valor aleatorio que se genera una vez por navegador y queda guardado
 *   en él (localStorage y una cookie de respaldo). La base solo guarda su sha256
 *   y lo exige para empezar, responder y avanzar. Es lo que realmente bloquea:
 *   otro celular u otro navegador no lo tienen.
 * - huella: sha256 de rasgos estables del equipo (sistema, pantalla, zona
 *   horaria...). No bloquea, porque dos celulares del mismo modelo pueden dar la
 *   misma; sirve para que el auxiliar vea cambios o equipos compartidos.
 * - descripcion: texto legible para el auxiliar, p. ej. "Android · Chrome · 412×915".
 *
 * El token es por navegador, no por usuario: si alguien inicia sesión con otra
 * cuenta en el mismo equipo, la base detecta que ese dispositivo ya está tomado.
 */

const CLAVE = 'sentri:dispositivo'

function leerCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${CLAVE.replace(':', '\\:')}=([^;]*)`))
  return m ? decodeURIComponent(m[1]) : null
}

function guardar(token: string) {
  try {
    localStorage.setItem(CLAVE, token)
  } catch {
    // Modo privado sin almacenamiento: queda la cookie.
  }
  // 400 días es el máximo que respetan los navegadores.
  document.cookie = `${CLAVE}=${encodeURIComponent(token)}; max-age=${60 * 60 * 24 * 400}; path=/; samesite=strict${
    location.protocol === 'https:' ? '; secure' : ''
  }`
}

function nuevoToken(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Token de este navegador; lo crea la primera vez. */
export function tokenDispositivo(): string {
  let token: string | null = null
  try {
    token = localStorage.getItem(CLAVE)
  } catch {
    token = null
  }
  token = token || leerCookie()
  if (!token || token.length < 32) token = nuevoToken()
  // Se reescribe siempre: si se borró una de las dos copias, la otra la repone.
  guardar(token)
  return token
}

function sistema(ua: string): string {
  if (/android/i.test(ua)) return 'Android'
  if (/iphone/i.test(ua)) return 'iPhone'
  if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad'
  if (/windows/i.test(ua)) return 'Windows'
  if (/mac os x|macintosh/i.test(ua)) return 'Mac'
  if (/cros/i.test(ua)) return 'ChromeOS'
  if (/linux/i.test(ua)) return 'Linux'
  return 'Otro sistema'
}

function navegador(ua: string): string {
  if (/edg\//i.test(ua)) return 'Edge'
  if (/opr\/|opera/i.test(ua)) return 'Opera'
  if (/samsungbrowser/i.test(ua)) return 'Samsung Internet'
  if (/firefox|fxios/i.test(ua)) return 'Firefox'
  if (/chrome|crios/i.test(ua)) return 'Chrome'
  if (/safari/i.test(ua)) return 'Safari'
  return 'Otro navegador'
}

/** Lado corto × lado largo: girar el celular no cambia el resultado. */
function pantalla(): string {
  const a = Math.min(screen.width, screen.height)
  const b = Math.max(screen.width, screen.height)
  return `${a}×${b}`
}

export function descripcionDispositivo(): string {
  const ua = navigator.userAgent
  return `${sistema(ua)} · ${navegador(ua)} · ${pantalla()}`
}

async function sha256(texto: string): Promise<string> {
  const datos = new TextEncoder().encode(texto)
  const hash = await crypto.subtle.digest('SHA-256', datos)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Sin la versión del navegador: se actualiza solo y cambiaría la huella. */
export async function huellaDispositivo(): Promise<string | null> {
  try {
    const ua = navigator.userAgent
    const nav = navigator as Navigator & { deviceMemory?: number }
    const rasgos = [
      sistema(ua),
      navegador(ua),
      pantalla(),
      window.devicePixelRatio,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
      navigator.language,
      navigator.hardwareConcurrency ?? '',
      navigator.maxTouchPoints ?? '',
      nav.deviceMemory ?? '',
    ].join('|')
    return await sha256(rasgos)
  } catch {
    // crypto.subtle solo existe en https o localhost.
    return null
  }
}

export type DatosDispositivo = {
  p_dispositivo: string
  p_huella: string | null
  p_descripcion: string
}

/** Todo lo que piden inscribirse, registrar e iniciar. */
export async function datosDispositivo(): Promise<DatosDispositivo> {
  return {
    p_dispositivo: tokenDispositivo(),
    p_huella: await huellaDispositivo(),
    p_descripcion: descripcionDispositivo(),
  }
}
