'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { formatFechaHora } from '@/lib/fecha'
import { datosDispositivo, descripcionDispositivo, tokenDispositivo } from '@/lib/dispositivo'
import { CompaneroAnimo } from '@/components/companero-animo'
import { precargarEditor, rutaExamen } from '@/lib/examen-sesion'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  CheckCircle,
  GraduationCap,
  RefreshCw,
  Smartphone,
} from 'lucide-react'

type EstadoLiberacion =
  | 'inscripcion'
  | 'inscripcion_cerrada'
  | 'esperando'
  | 'disponible'
  | 'en_curso'
  | 'finalizado'
  | 'vencida'

type ExamenLiberacion = {
  id: string
  titulo: string
  puntos: number
  duracion_minutos: number
  /** Minutos que cuesta cada salida; 0 = sin modo seguro. */
  penalizacion_minutos: number
  total_preguntas: number
  disponible_desde: string | null
  fecha_limite: string | null
  inscripcion_hasta: string | null
  inscrito: boolean
  inscrito_en: string | null
  dispositivo: string | null
  /** El auxiliar liberó el dispositivo anterior: debe registrar uno nuevo. */
  dispositivo_pendiente: boolean
  /** Este navegador es el registrado. */
  dispositivo_coincide: boolean
  intentos_usados: number
  mejor_puntos: number | null
  estado: EstadoLiberacion
}

type MisLiberaciones = {
  nota_actual: number | null
  inscrito_en: string | null
  examenes: ExamenLiberacion[]
}

function Aviso({
  tipo,
  icono: Icono = AlertCircle,
  children,
}: {
  tipo: 'error' | 'alerta' | 'info'
  icono?: React.ElementType
  children: React.ReactNode
}) {
  const clases = {
    error:
      'border-red-200 bg-red-50 text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400',
    alerta:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300',
    info: 'border-info/30 bg-info/5 text-muted-foreground',
  }[tipo]
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${clases}`}>
      <Icono className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

export default function LiberacionPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [datos, setDatos] = useState<MisLiberaciones | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [descripcion, setDescripcion] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [porInscribir, setPorInscribir] = useState<ExamenLiberacion | null>(null)
  const [acepta, setAcepta] = useState(false)
  const [porRegistrar, setPorRegistrar] = useState(false)

  // El editor de código se descarga mientras mira la lista.
  useEffect(() => precargarEditor(), [])

  const cargar = useCallback(async (dispositivo: string) => {
    const { data, error: rpcError } = await supabase.rpc('mis_liberaciones', {
      p_dispositivo: dispositivo,
    })
    if (rpcError) {
      console.error(rpcError)
      setError('No se pudo cargar el examen de liberación.')
      return
    }
    setDatos(data as MisLiberaciones)
  }, [])

  useEffect(() => {
    const init = async () => {
      try {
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

        if (roleData?.rol === 'auxiliar') {
          router.push('/liberacion/admin')
          return
        }
        if (roleData?.rol !== 'estudiante' && roleData?.rol !== 'delegado') {
          router.push('/dashboard')
          return
        }

        const t = tokenDispositivo()
        setToken(t)
        setDescripcion(descripcionDispositivo())
        await cargar(t)
      } catch (err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [router, cargar])

  const recargar = async () => {
    if (!token) return
    setError(null)
    setOcupado('recargar')
    await cargar(token)
    setOcupado(null)
  }

  const inscribirse = async () => {
    if (!porInscribir || !token) return
    const ex = porInscribir
    setPorInscribir(null)
    setOcupado(ex.id)
    setError(null)
    const { error: rpcError } = await supabase.rpc('inscribirse_liberacion', {
      p_examen: ex.id,
      ...(await datosDispositivo()),
    })
    if (rpcError) setError(rpcError.message)
    await cargar(token)
    setOcupado(null)
  }

  const registrarDispositivo = async () => {
    if (!token) return
    setPorRegistrar(false)
    setOcupado('registrar')
    setError(null)
    const { error: rpcError } = await supabase.rpc(
      'registrar_dispositivo_liberacion',
      await datosDispositivo(),
    )
    if (rpcError) setError(rpcError.message)
    await cargar(token)
    setOcupado(null)
  }

  /** A la sala de espera del examen: instrucciones, cuenta regresiva y botón. */
  const abrir = (ex: ExamenLiberacion) => {
    setOcupado(ex.id)
    router.push(rutaExamen('liberacion', ex.id))
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-primary" />
          <p className="animate-pulse text-muted-foreground">Cargando...</p>
        </div>
      </div>
    )
  }

  const examenes = datos?.examenes ?? []
  const inscrito = examenes.find((e) => e.inscrito) ?? null
  const notaActual = Number(datos?.nota_actual ?? 0)

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-1 flex items-center gap-3">
            <div className="shrink-0 rounded-xl bg-chart-4/10 p-2 sm:p-2.5">
              <GraduationCap className="h-5 w-5 text-chart-4 sm:h-6 sm:w-6" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Liberación</h1>
          </div>
          <p className="ml-11 text-sm text-muted-foreground sm:ml-14">
            Examen de selección múltiple que reemplaza toda tu nota de la materia. Tu
            nota depende del porcentaje de aciertos.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5"
          disabled={ocupado !== null}
          onClick={() => void recargar()}
        >
          <RefreshCw className={`h-4 w-4 ${ocupado === 'recargar' ? 'animate-spin' : ''}`} />
          Actualizar
        </Button>
      </div>

      <div className="mb-4 space-y-3">
        {error && <Aviso tipo="error">{error}</Aviso>}

        {!inscrito && examenes.length > 0 && (
          <Aviso tipo="alerta" icono={AlertTriangle}>
            Tu nota actual es{' '}
            <strong className="tabular-nums">{notaActual.toFixed(2)} pts</strong>. Si te
            inscribes pasará a <strong>0</strong> y solo contará la nota del examen de
            liberación.
          </Aviso>
        )}

        {inscrito && (
          <Aviso tipo="info" icono={Smartphone}>
            Estás inscrito. Tus notas anteriores ya cuentan 0 y tu nota será la del
            examen. Solo puedes rendirlo desde el dispositivo que registraste
            {inscrito.dispositivo ? (
              <>
                : <strong className="font-semibold text-foreground">{inscrito.dispositivo}</strong>
              </>
            ) : null}
            .
          </Aviso>
        )}

        {inscrito?.dispositivo_pendiente && (
          <Aviso tipo="alerta" icono={Smartphone}>
            <p>
              El auxiliar liberó tu dispositivo anterior. Registra el dispositivo desde el
              que vas a rendir el examen.
            </p>
            <Button
              size="sm"
              className="mt-2"
              disabled={ocupado !== null}
              onClick={() => setPorRegistrar(true)}
            >
              {ocupado === 'registrar' ? 'Registrando...' : 'Registrar este dispositivo'}
            </Button>
          </Aviso>
        )}

        {inscrito &&
          !inscrito.dispositivo_pendiente &&
          !inscrito.dispositivo_coincide &&
          !['finalizado', 'vencida'].includes(inscrito.estado) && (
            <Aviso tipo="error" icono={Smartphone}>
              Este no es el dispositivo que registraste al inscribirte
              {inscrito.dispositivo ? ` (${inscrito.dispositivo})` : ''}. Abre esta
              página desde ese dispositivo y el mismo navegador. Si lo perdiste o
              borraste los datos del navegador, pide al auxiliar que lo libere.
            </Aviso>
          )}
      </div>

      {examenes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No hay exámenes de liberación disponibles por ahora.
        </p>
      ) : (
        <div className="space-y-3">
          {examenes.map((ex, i) => {
            const bloqueadoDispositivo =
              ex.inscrito && (ex.dispositivo_pendiente || !ex.dispositivo_coincide)
            return (
              <Card key={ex.id} className="border-border shadow-sm">
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <CompaneroAnimo indice={i} className="h-11 w-11" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{ex.titulo}</p>
                        {ex.inscrito && (
                          <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400">
                            Inscrito
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {ex.total_preguntas} preguntas · {ex.duracion_minutos} min · vale{' '}
                        {Number(ex.puntos).toFixed(2)} pts · una sola oportunidad
                      </p>
                      {(ex.disponible_desde || ex.fecha_limite) && (
                        <p className="flex items-center gap-1 text-xs text-muted-foreground">
                          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                          {ex.disponible_desde
                            ? `Se rinde desde el ${formatFechaHora(ex.disponible_desde)}`
                            : 'Se rinde'}
                          {ex.fecha_limite &&
                            ` hasta el ${formatFechaHora(ex.fecha_limite)}`}
                        </p>
                      )}
                      {!ex.inscrito && ex.inscripcion_hasta && (
                        <p className="text-xs text-muted-foreground">
                          Inscripciones hasta el {formatFechaHora(ex.inscripcion_hasta)}
                        </p>
                      )}
                    </div>
                  </div>

                  {ex.estado === 'inscripcion' ? (
                    <Button
                      disabled={ocupado !== null}
                      onClick={() => {
                        setAcepta(false)
                        setPorInscribir(ex)
                      }}
                      className="w-full shrink-0 sm:w-auto"
                    >
                      {ocupado === ex.id ? 'Inscribiendo...' : 'Inscribirse'}
                    </Button>
                  ) : ex.estado === 'inscripcion_cerrada' ? (
                    <p className="shrink-0 text-sm font-semibold text-muted-foreground">
                      Inscripciones cerradas
                    </p>
                  ) : ex.estado === 'esperando' &&
                    !(ex.disponible_desde && new Date(ex.disponible_desde) > new Date()) ? (
                    <p className="shrink-0 text-sm font-semibold text-muted-foreground">
                      Aún no habilitado
                    </p>
                  ) : ex.estado === 'vencida' ? (
                    <p className="shrink-0 text-sm font-semibold text-muted-foreground">
                      No lo rendiste
                    </p>
                  ) : ex.estado === 'finalizado' ? (
                    <p className="flex shrink-0 items-center gap-1.5 text-sm font-semibold tabular-nums">
                      <CheckCircle className="h-4 w-4 text-emerald-500" />
                      {Number(ex.mejor_puntos ?? 0).toFixed(2)} /{' '}
                      {Number(ex.puntos).toFixed(2)} pts
                    </p>
                  ) : (
                    <Button
                      disabled={ocupado !== null || bloqueadoDispositivo}
                      onClick={() => abrir(ex)}
                      className="w-full shrink-0 sm:w-auto"
                    >
                      {ocupado === ex.id
                        ? 'Abriendo...'
                        : ex.estado === 'en_curso'
                          ? 'Continuar'
                          : ex.estado === 'esperando'
                            ? 'Ir a la sala'
                            : 'Comenzar'}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {/* Inscripción: registra el dispositivo y deja las notas en 0. */}
      <AlertDialog
        open={porInscribir !== null}
        onOpenChange={(abierto) => {
          if (!abierto) setPorInscribir(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Inscribirte al examen de liberación?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-left text-sm text-muted-foreground">
                <div className="flex gap-2 rounded-lg border border-info/30 bg-info/5 p-3">
                  <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-info" />
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">
                      Se registrará este dispositivo
                    </p>
                    <p>
                      Solo podrás rendir el examen desde este dispositivo y este
                      navegador
                      {descripcion && <> ({descripcion})</>}
                      . Ningún otro estudiante podrá usarlo para su examen.
                    </p>
                    <p>
                      No uses modo incógnito ni borres los datos del navegador: perderías
                      el registro y tendrías que pedir al auxiliar que lo libere.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="space-y-1">
                    <p className="font-semibold text-foreground">
                      Tu nota actual pasará a 0
                    </p>
                    <p>
                      Hoy tienes{' '}
                      <strong className="tabular-nums text-foreground">
                        {notaActual.toFixed(2)} pts
                      </strong>
                      . El examen de liberación reemplaza todas tus notas anteriores
                      (asistencia, extras, actividades, presentaciones y
                      recuperaciones).
                    </p>
                  </div>
                </div>
                <p>
                  La inscripción es definitiva: solo el auxiliar puede anularla.
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <Checkbox
              checked={acepta}
              onCheckedChange={(v) => setAcepta(v === true)}
              className="mt-0.5"
            />
            <span>
              Entiendo que se registrará este dispositivo y que mi nota actual pasará a 0.
            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={!acepta} onClick={() => void inscribirse()}>
              Inscribirme
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={porRegistrar} onOpenChange={setPorRegistrar}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Registrar este dispositivo?</AlertDialogTitle>
            <AlertDialogDescription>
              Desde ahora solo podrás rendir el examen desde este dispositivo y este
              navegador
              {descripcion && <> ({descripcion})</>}. No
              uses modo incógnito ni borres los datos del navegador.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void registrarDispositivo()}>
              Registrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </main>
  )
}
