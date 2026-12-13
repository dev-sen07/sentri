'use client'

/**
 * Sala de espera y examen (recuperación o liberación).
 *
 * La sala muestra requisitos e instrucciones y una cuenta regresiva: hasta la
 * hora programada (liberación con "se puede rendir desde"), o de 5 segundos al
 * pulsar Comenzar. Al llegar a 0 arranca el examen en esta misma página, con el
 * menú lateral comprimido.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { datosDispositivo, tokenDispositivo } from '@/lib/dispositivo'
import {
  borrarConfirmado,
  estaConfirmado,
  marcarConfirmado,
  precargarEditor,
  rutaLista,
  type TipoExamen,
} from '@/lib/examen-sesion'
import { formatTiempo } from '@/lib/recuperacion'
import {
  Examen,
  PantallaResultado,
  type PreguntaEnCurso,
  type Resultado,
} from '@/components/examen-en-curso'
import { useSidebar } from '@/components/ui/sidebar'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  AlertCircle,
  ArrowLeft,
  BatteryCharging,
  BellOff,
  Hourglass,
  ListChecks,
  PanelsTopLeft,
  Play,
  ShieldAlert,
  Smartphone,
  Timer,
  Undo2,
  Wifi,
} from 'lucide-react'

/** Lo que las listas dicen del examen; basta para la sala de espera. */
type InfoExamen = {
  id: string
  titulo: string
  puntos: number
  duracion_minutos: number
  penalizacion_minutos: number
  total_preguntas: number
  max_intentos?: number
  intentos_usados?: number
  estado: string
  // Solo liberación.
  inscrito?: boolean
  dispositivo_coincide?: boolean
  segundos_para_inicio?: number
}

type Fase =
  | { tipo: 'cargando' }
  | { tipo: 'sala'; info: InfoExamen }
  | { tipo: 'examen'; inicial: PreguntaEnCurso }
  | { tipo: 'resultado'; resultado: Resultado }
  | { tipo: 'error'; mensaje: string }

const NOMBRE: Record<TipoExamen, string> = {
  recuperacion: 'la recuperación',
  liberacion: 'el examen de liberación',
}

/** Segundos de la cuenta regresiva al pulsar Comenzar. */
const CUENTA_INICIO = 5

const esTipo = (t: string): t is TipoExamen => t === 'recuperacion' || t === 'liberacion'

/** Comprime el menú lateral mientras se está en la página y lo deja como estaba al salir. */
function useMenuComprimido() {
  const sidebar = useSidebar()
  const ref = useRef(sidebar)
  useEffect(() => {
    ref.current = sidebar
  })
  useEffect(() => {
    const estabaAbierto = ref.current.open
    ref.current.setOpen(false)
    ref.current.setOpenMobile(false)
    return () => {
      if (estabaAbierto) ref.current.setOpen(true)
    }
  }, [])
}

export default function PaginaExamen() {
  const router = useRouter()
  const params = useParams<{ tipo: string; id: string }>()
  const tipo = esTipo(params.tipo) ? params.tipo : null
  const id = params.id

  const [fase, setFase] = useState<Fase>({ tipo: 'cargando' })
  const [token, setToken] = useState<string | undefined>(undefined)
  // Evita dos inicios (StrictMode, doble clic): el segundo contaría como reingreso.
  const iniciando = useRef(false)

  useMenuComprimido()
  // Que el editor de código ya esté descargado al ver la primera pregunta.
  useEffect(() => precargarEditor(), [])

  const comenzar = useCallback(async () => {
    if (!tipo || iniciando.current) return
    iniciando.current = true
    marcarConfirmado(id)
    setFase({ tipo: 'cargando' })
    const { data, error } =
      tipo === 'liberacion'
        ? await supabase.rpc('iniciar_liberacion', {
            p_examen: id,
            ...(await datosDispositivo()),
          })
        : await supabase.rpc('iniciar_recuperacion', { p_recuperacion: id })
    if (error) {
      iniciando.current = false
      borrarConfirmado(id)
      setFase({ tipo: 'error', mensaje: error.message })
      return
    }
    const r = data as PreguntaEnCurso | Resultado
    if (r.estado === 'en_curso') {
      setFase({ tipo: 'examen', inicial: r })
    } else {
      borrarConfirmado(id)
      setFase({ tipo: 'resultado', resultado: r })
    }
  }, [tipo, id])

  useEffect(() => {
    const init = async () => {
      if (!tipo) {
        setFase({ tipo: 'error', mensaje: 'Examen no encontrado.' })
        return
      }
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!session) {
        router.push('/login')
        return
      }
      const { data: roleData } = await supabase
        .from('usuarios_roles')
        .select('rol')
        .eq('user_id', session.user.id)
        .single()
      if (roleData?.rol !== 'estudiante' && roleData?.rol !== 'delegado') {
        router.push('/dashboard')
        return
      }

      const t = tipo === 'liberacion' ? tokenDispositivo() : undefined
      setToken(t)

      const { data, error } =
        tipo === 'liberacion'
          ? await supabase.rpc('mis_liberaciones', { p_dispositivo: t })
          : await supabase.rpc('mis_recuperaciones')
      if (error) {
        setFase({ tipo: 'error', mensaje: 'No se pudo cargar el examen.' })
        return
      }
      const lista = (
        tipo === 'liberacion' ? (data as { examenes: InfoExamen[] }).examenes : data
      ) as InfoExamen[]
      const info = lista.find((e) => e.id === id)
      const enSala =
        info &&
        ['disponible', 'en_curso', 'esperando'].includes(info.estado) &&
        (tipo === 'recuperacion' || (info.inscrito && info.dispositivo_coincide))
      if (!info || !enSala) {
        borrarConfirmado(id)
        router.replace(rutaLista(tipo))
        return
      }
      // Recargó durante el examen: vuelve directo (el servidor lo cobra como salida).
      if (info.estado === 'en_curso' && estaConfirmado(id)) {
        await comenzar()
        return
      }
      setFase({ tipo: 'sala', info })
    }
    void init()
  }, [tipo, id, router, comenzar])

  const onResultado = useCallback(
    (r: Resultado) => {
      borrarConfirmado(id)
      setFase({ tipo: 'resultado', resultado: r })
    },
    [id],
  )

  const volver = () => router.push(tipo ? rutaLista(tipo) : '/dashboard')

  if (fase.tipo === 'cargando') {
    return (
      <div className="flex flex-1 items-center justify-center py-24">
        <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-primary" />
      </div>
    )
  }

  if (fase.tipo === 'error') {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-12">
        <Card>
          <CardContent className="space-y-4">
            <p className="flex items-start gap-2 text-sm text-red-600 dark:text-red-400">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {fase.mensaje}
            </p>
            <Button onClick={volver} variant="outline" className="w-full gap-2">
              <ArrowLeft className="h-4 w-4" />
              Volver
            </Button>
          </CardContent>
        </Card>
      </main>
    )
  }

  if (fase.tipo === 'resultado') {
    return (
      <div className="py-6">
        <PantallaResultado resultado={fase.resultado} onVolver={volver}>
          {tipo === 'liberacion' && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">
              Es tu nota final de la materia.
            </p>
          )}
        </PantallaResultado>
      </div>
    )
  }

  if (fase.tipo === 'examen' && tipo) {
    return (
      <div className="pt-2">
        <Examen
          inicial={fase.inicial}
          onResultado={onResultado}
          dispositivo={token}
          nombre={NOMBRE[tipo]}
          desvanecerSinMouse={tipo === 'liberacion'}
        />
      </div>
    )
  }

  if (fase.tipo !== 'sala' || !tipo) return null
  return <Sala tipo={tipo} info={fase.info} onComenzar={comenzar} />
}

/** Sala de espera: cuenta regresiva, requisitos e instrucciones. */
function Sala({
  tipo,
  info,
  onComenzar,
}: {
  tipo: TipoExamen
  info: InfoExamen
  onComenzar: () => void
}) {
  const enCurso = info.estado === 'en_curso'
  const programado = (info.segundos_para_inicio ?? 0) > 0

  // Hora (del reloj local) en que arranca. Con hora programada viene del
  // servidor; si no, se fija al pulsar Comenzar. +1 s de margen contra el desfase.
  const [inicio, setInicio] = useState<number | null>(() =>
    programado ? Date.now() + (info.segundos_para_inicio! + 1) * 1000 : null,
  )
  const [faltan, setFaltan] = useState<number | null>(
    programado ? info.segundos_para_inicio! + 1 : null,
  )
  const arrancado = useRef(false)

  useEffect(() => {
    if (inicio === null) return
    const tic = () => {
      const s = Math.max(0, Math.ceil((inicio - Date.now()) / 1000))
      setFaltan(s)
      if (s === 0 && !arrancado.current) {
        arrancado.current = true
        onComenzar()
      }
    }
    const idTic = setInterval(tic, 250)
    return () => clearInterval(idTic)
  }, [inicio, onComenzar])

  const esperandoHabilitar = info.estado === 'esperando' && !programado
  const contando = faltan !== null
  const unaSola = tipo === 'liberacion' || (info.max_intentos ?? 1) <= 1

  const requisitos = [
    { icono: Wifi, texto: 'Internet estable' },
    { icono: BatteryCharging, texto: 'Batería cargada o cargador conectado' },
    { icono: BellOff, texto: 'Notificaciones en silencio' },
    { icono: PanelsTopLeft, texto: 'Otras pestañas y apps cerradas' },
    ...(tipo === 'liberacion'
      ? [{ icono: Smartphone, texto: 'El dispositivo y navegador de tu inscripción' }]
      : []),
  ]

  const instrucciones = [
    { icono: ListChecks, texto: `${info.total_preguntas} preguntas de selección múltiple` },
    { icono: Timer, texto: 'Cada pregunta tiene su tiempo. Al acabarse, pasa a la siguiente.' },
    { icono: Undo2, texto: 'No puedes volver a una pregunta anterior.' },
    ...(info.penalizacion_minutos > 0
      ? [
          {
            icono: ShieldAlert,
            texto: `Salir del examen (otra pestaña o app, atrás, recargar, cerrar): −${info.penalizacion_minutos} min`,
            alerta: true,
          },
        ]
      : []),
    {
      icono: AlertCircle,
      texto:
        tipo === 'liberacion'
          ? 'Una sola oportunidad. Es tu nota final.'
          : unaSola
            ? 'Una sola oportunidad.'
            : `Oportunidad ${Number(info.intentos_usados ?? 0) + 1} de ${info.max_intentos}. Cuenta la mejor nota.`,
    },
  ]

  return (
    <main className="mx-auto w-full max-w-2xl space-y-4 px-4 py-6 sm:py-8">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">
            Sala de espera
          </p>
          <h1 className="truncate text-xl font-bold sm:text-2xl">{info.titulo}</h1>
        </div>
        {!contando && (
          <Button asChild variant="ghost" size="sm" className="shrink-0 gap-1.5">
            <Link href={rutaLista(tipo)}>
              <ArrowLeft className="h-4 w-4" />
              Salir
            </Link>
          </Button>
        )}
      </div>

      {/* Cuenta regresiva / botón */}
      <Card className="overflow-hidden border-primary/30">
        <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
          {contando ? (
            <>
              <p className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
                <Hourglass className="h-4 w-4" />
                El examen empieza en
              </p>
              <p
                className={`font-mono font-bold tabular-nums ${
                  faltan! <= 5 ? 'animate-pulse text-6xl text-primary' : 'text-5xl'
                }`}
              >
                {faltan! <= 60 ? faltan : formatTiempo(faltan!)}
              </p>
              <p className="text-xs text-muted-foreground">No cierres esta página.</p>
            </>
          ) : esperandoHabilitar ? (
            <>
              <Hourglass className="h-8 w-8 text-muted-foreground" />
              <p className="font-semibold">Aún no habilitado</p>
              <p className="text-sm text-muted-foreground">Espera al auxiliar.</p>
              <Button variant="outline" onClick={() => location.reload()}>
                Actualizar
              </Button>
            </>
          ) : (
            <>
              {enCurso && (
                <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                  Tienes un examen en curso
                  {info.penalizacion_minutos > 0 &&
                    ` · volver cuenta como salida (−${info.penalizacion_minutos} min)`}
                </p>
              )}
              <Button
                size="lg"
                className="gap-2 px-10 text-base"
                onClick={() => {
                  if (enCurso) {
                    onComenzar()
                    return
                  }
                  setInicio(Date.now() + CUENTA_INICIO * 1000)
                  setFaltan(CUENTA_INICIO)
                }}
              >
                <Play className="h-5 w-5" />
                {enCurso ? 'Continuar' : 'Comenzar'}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardContent className="space-y-3">
            <h2 className="text-sm font-semibold">Requisitos</h2>
            <ul className="space-y-2">
              {requisitos.map(({ icono: Icono, texto }) => (
                <li key={texto} className="flex items-start gap-2 text-sm">
                  <Icono className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  {texto}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="space-y-3">
            <h2 className="text-sm font-semibold">Instrucciones</h2>
            <ul className="space-y-2">
              {instrucciones.map(({ icono: Icono, texto, ...resto }) => {
                const alerta = 'alerta' in resto && resto.alerta
                return (
                  <li
                    key={texto}
                    className={`flex items-start gap-2 text-sm ${
                      alerta ? 'font-medium text-red-600 dark:text-red-400' : ''
                    }`}
                  >
                    <Icono
                      className={`mt-0.5 h-4 w-4 shrink-0 ${alerta ? '' : 'text-primary'}`}
                    />
                    {texto}
                  </li>
                )
              })}
            </ul>
          </CardContent>
        </Card>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        {Number(info.puntos).toFixed(2)} pts · unos {Math.round(Number(info.duracion_minutos))}{' '}
        min
      </p>
    </main>
  )
}
