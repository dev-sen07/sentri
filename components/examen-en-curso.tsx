'use client'

/**
 * Examen de selección múltiple en curso y su pantalla de resultado. Lo comparten
 * la recuperación y el examen de liberación: el servidor entrega una pregunta a
 * la vez, controla el tiempo y califica.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  formatTiempo,
  LETRAS,
  mensajeDePregunta,
  mensajeDeResultado,
  porcentajeAciertos,
} from '@/lib/recuperacion'
import { CompaneroAnimo, Confeti } from '@/components/companero-animo'
import { BloqueCodigo, TextoConCodigo } from '@/components/texto-con-codigo'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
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
  ArrowRight,
  CheckCircle,
  Eye,
  ShieldAlert,
  Timer,
} from 'lucide-react'
import {
  AVISO_IA,
  MarcaDeAgua,
  PantallaBloqueo,
  useModoSeguro,
  VeloInactividad,
} from '@/components/modo-seguro'

export type Resultado = {
  estado: 'finalizado'
  recuperacion_id: string
  titulo: string
  puntos: number
  numero: number
  max_intentos: number
  correctas: number
  total_preguntas: number
  puntos_obtenidos: number
  mejor_puntos: number
  intentos_usados: number
  /** Marcadas en pantalla que llegaron al servidor después del límite. */
  rechazadas?: number
  /** Modo seguro: veces que salió y tiempo que perdió por eso. */
  salidas?: number
  segundos_penalizados?: number
}

/** El servidor solo entrega la pregunta actual: no hay forma de ver las demás. */
export type PreguntaEnCurso = {
  estado: 'en_curso'
  intento_id: string
  titulo: string
  puntos: number
  numero: number
  max_intentos: number
  segundos_restantes: number
  posicion: number
  total_preguntas: number
  respuesta: number | null
  /** Minutos que cuesta cada salida; 0 = sin modo seguro. */
  penalizacion_minutos?: number
  salidas?: number
  /** Nombre y CI para la marca de agua. */
  marca?: string
  /** Lo que le queda a esta pregunta; null = sin tiempo propio. */
  segundos_pregunta?: number | null
  /** Segundos que tenía esta pregunta (para la barra). */
  tiempo_pregunta?: number | null
  pregunta: {
    id: string
    enunciado: string
    codigo: string | null
    /** Ya vienen barajadas. Se responde con la posición en esta lista. */
    opciones: string[]
  }
}

/** Sostener el dedo más que esto es leer, no elegir. */
const MS_TOQUE_LARGO = 300

/**
 * Inciso difuminado: se lee solo mientras el mouse está encima o, en celulares,
 * mientras se mantiene presionado (no hay hover en una pantalla táctil). Con
 * teclado se revela al enfocarlo.
 *
 * En celular leer y elegir usan el mismo dedo: un toque corto elige, y soltar
 * después de leer no marca nada.
 *
 * Es un freno a las capturas y al copiado, no una protección real: el texto está
 * en la página y se puede leer desde las herramientas del navegador.
 */
function OpcionDifuminada({
  nombre,
  posicion,
  texto,
  marcada,
  bloqueada,
  onElegir,
}: {
  nombre: string
  posicion: number
  texto: string
  marcada: boolean
  bloqueada: boolean
  onElegir: () => void
}) {
  const [visible, setVisible] = useState(false)
  const inicioToque = useRef<number | null>(null)
  const fueLargo = useRef(false)

  return (
    <label
      onPointerEnter={(e) => {
        if (e.pointerType === 'mouse') setVisible(true)
      }}
      onPointerLeave={() => {
        setVisible(false)
        inicioToque.current = null
      }}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse') return
        inicioToque.current = Date.now()
        fueLargo.current = false
        setVisible(true)
      }}
      onPointerUp={(e) => {
        if (e.pointerType === 'mouse') return
        fueLargo.current =
          inicioToque.current !== null &&
          Date.now() - inicioToque.current >= MS_TOQUE_LARGO
        inicioToque.current = null
        setVisible(false)
      }}
      // Al arrastrar para hacer scroll el navegador cancela el toque: se oculta.
      onPointerCancel={() => {
        inicioToque.current = null
        setVisible(false)
      }}
      onClick={(e) => {
        if (fueLargo.current) {
          fueLargo.current = false
          e.preventDefault()
        }
      }}
      // El toque largo abre el menú de copiar en los celulares.
      onContextMenu={(e) => e.preventDefault()}
      onCopy={(e) => e.preventDefault()}
      className={`flex min-h-11 cursor-pointer touch-pan-y select-none items-center gap-3 rounded-lg border px-3 py-2 text-sm transition-colors [-webkit-touch-callout:none] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring ${
        marcada
          ? 'border-primary bg-primary/10 font-medium'
          : 'border-border hover:bg-muted'
      } ${bloqueada ? 'pointer-events-none opacity-60' : ''}`}
    >
      <input
        type="radio"
        name={nombre}
        className="sr-only"
        checked={marcada}
        disabled={bloqueada}
        onChange={onElegir}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) setVisible(true)
        }}
        onBlur={() => setVisible(false)}
      />
      <span
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border text-xs font-semibold ${
          marcada
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-border text-muted-foreground'
        }`}
      >
        {LETRAS[posicion]}
      </span>
      <div
        data-visible={visible}
        className={`min-w-0 flex-1 transition-[filter] duration-150 ${
          visible ? '' : 'blur-[6px]'
        }`}
      >
        <TextoConCodigo texto={texto} />
      </div>
    </label>
  )
}

/**
 * Compañero de la pregunta. Salta al responder, pero el mensaje es el mismo
 * sea la respuesta correcta o no: no debe servir de pista.
 */
function AnimoDePregunta({
  indice,
  respuesta,
}: {
  indice: number
  respuesta: number | null
}) {
  const respondida = respuesta !== null
  return (
    <div className="flex items-end gap-2 pt-1">
      {/* key: cambiar de opción repite el salto */}
      <CompaneroAnimo
        key={respuesta ?? 'sin-responder'}
        indice={indice}
        feliz={respondida}
        className="h-11 w-11"
      />
      <p
        key={respondida ? 'despues' : 'antes'}
        data-animo
        className="relative mb-1.5 animate-[comp-burbuja_0.25s_ease-out] rounded-xl rounded-bl-sm bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground"
      >
        {mensajeDePregunta(indice, respondida)}
      </p>
    </div>
  )
}

/**
 * Respuesta que quedó sin confirmar en este dispositivo (recarga o reinicio con
 * mala señal). El servidor la vuelve a validar al enviarla.
 */
function leerPendiente(clave: string, preguntaId: string): number | null {
  try {
    const datos = JSON.parse(localStorage.getItem(clave) ?? '{}') as {
      pregunta?: string
      opcion?: unknown
    }
    const { opcion } = datos
    return datos.pregunta === preguntaId &&
      Number.isInteger(opcion) &&
      (opcion as number) >= 0 &&
      (opcion as number) <= 3
      ? (opcion as number)
      : null
  } catch {
    return null
  }
}

export function Examen({
  inicial,
  onResultado,
  dispositivo,
  nombre = 'la recuperación',
  desvanecerSinMouse = false,
}: {
  inicial: PreguntaEnCurso
  onResultado: (r: Resultado) => void
  /** Token del dispositivo registrado: la liberación lo exige en cada llamada. */
  dispositivo?: string
  /** Para los textos: '¿Finalizar la recuperación?' */
  nombre?: string
  /** Sin mover el mouse, la página se desvanece hasta quedar en blanco. */
  desvanecerSinMouse?: boolean
}) {
  const intentoId = inicial.intento_id
  const clavePendiente = `recuperacion:${intentoId}:pendiente`

  const [actual, setActual] = useState(inicial)
  const [marcada, setMarcada] = useState<number | null>(
    () => leerPendiente(clavePendiente, inicial.pregunta.id) ?? inicial.respuesta,
  )
  const [restante, setRestante] = useState(inicial.segundos_restantes)
  // Hora fija en que vence. Cambia si el servidor descuenta una penalización.
  const [fin, setFin] = useState(() => Date.now() + inicial.segundos_restantes * 1000)
  // Igual para la pregunta actual, si tiene tiempo propio.
  const [finPregunta, setFinPregunta] = useState<number | null>(() =>
    inicial.segundos_pregunta == null ? null : Date.now() + inicial.segundos_pregunta * 1000,
  )
  const [restantePregunta, setRestantePregunta] = useState<number | null>(
    inicial.segundos_pregunta ?? null,
  )
  const [finalizando, setFinalizando] = useState(false)
  const [avanzando, setAvanzando] = useState(false)
  const [errorGuardado, setErrorGuardado] = useState(false)
  const [errorFinal, setErrorFinal] = useState<string | null>(null)
  const [confirmar, setConfirmar] = useState<'pasar' | 'finalizar' | null>(null)

  // Respuesta marcada que aún no confirmó el servidor.
  const pendiente = useRef<{ pregunta: string; opcion: number } | null>(null)
  const vaciando = useRef<Promise<void> | null>(null)
  const terminando = useRef(false)
  const rechazadas = useRef(0)
  const tarjeta = useRef<HTMLElement | null>(null)

  const ajustarTiempo = useCallback((segundos: number, segundosPregunta: number | null) => {
    setFin(Date.now() + segundos * 1000)
    setRestante(segundos)
    setFinPregunta(segundosPregunta == null ? null : Date.now() + segundosPregunta * 1000)
    setRestantePregunta(segundosPregunta)
  }, [])

  const penalizacion = inicial.penalizacion_minutos ?? 0
  const seguro = useModoSeguro({
    intentoId,
    dispositivo,
    activo: penalizacion > 0,
    salidasIniciales: inicial.salidas ?? 0,
    onTiempo: ajustarTiempo,
  })
  const { detener } = seguro

  /** Copia la pendiente al dispositivo: recargar no debe perderla. */
  const persistir = useCallback(() => {
    try {
      if (pendiente.current) {
        localStorage.setItem(clavePendiente, JSON.stringify(pendiente.current))
      } else {
        localStorage.removeItem(clavePendiente)
      }
    } catch {
      // Sin almacenamiento (modo privado) solo se pierde este respaldo.
    }
  }, [clavePendiente])

  /** Envía la pendiente. Si falla la red, queda para reintentar. */
  const vaciar = useCallback((): Promise<void> => {
    if (vaciando.current) return vaciando.current

    const tarea = (async () => {
      while (pendiente.current) {
        const { pregunta, opcion } = pendiente.current
        const { data, error } = await supabase.rpc('responder_recuperacion', {
          p_intento: intentoId,
          p_pregunta: pregunta,
          p_opcion: opcion,
          p_dispositivo: dispositivo,
        })
        if (error) {
          setErrorGuardado(true)
          return
        }
        if (data === 'otra_pregunta') {
          // Avanzó desde otra pestaña: esta ya no es la pregunta actual.
          pendiente.current = null
          persistir()
          setErrorGuardado(false)
          setErrorFinal(
            'Avanzaste desde otra pestaña o dispositivo. Recarga la página para continuar.',
          )
          return
        }
        if (data !== 'guardado') {
          // Ya no se acepta: se cuenta para avisarle junto con la nota, porque
          // en pantalla sigue marcada.
          rechazadas.current += 1
          pendiente.current = null
          persistir()
          setErrorGuardado(false)
          return
        }
        // Si cambió de opción mientras viajaba, la nueva sigue pendiente.
        if (
          pendiente.current?.pregunta === pregunta &&
          pendiente.current.opcion === opcion
        ) {
          pendiente.current = null
          persistir()
        }
      }
      setErrorGuardado(false)
    })().finally(() => {
      vaciando.current = null
    })

    vaciando.current = tarea
    return tarea
  }, [intentoId, persistir, dispositivo])

  // Reenvía lo que quedó sin confirmar en una visita anterior.
  useEffect(() => {
    const init = async () => {
      const opcion = leerPendiente(clavePendiente, inicial.pregunta.id)
      if (opcion !== null) {
        pendiente.current = { pregunta: inicial.pregunta.id, opcion }
      }
      await vaciar()
    }
    init()
  }, [clavePendiente, inicial.pregunta.id, vaciar])

  const terminar = useCallback(
    async (tiempoAgotado: boolean) => {
      if (terminando.current) return
      terminando.current = true
      setFinalizando(true)
      setErrorFinal(null)

      await vaciar()

      // Terminando a mano no se califica con una respuesta sin guardar. Si se
      // acabó el tiempo sí: el servidor ya no aceptaría más.
      if (!tiempoAgotado && pendiente.current) {
        terminando.current = false
        setFinalizando(false)
        setErrorFinal(
          'Tu respuesta no se guardó. Revisa tu conexión y vuelve a intentarlo.',
        )
        return
      }

      const { data, error } = await supabase.rpc('finalizar_recuperacion', {
        p_intento: intentoId,
        p_dispositivo: dispositivo,
      })
      if (error) {
        terminando.current = false
        setFinalizando(false)
        setErrorFinal(
          tiempoAgotado
            ? 'Se acabó el tiempo y no se pudo conectar. Tus respuestas guardadas se calificarán igual: vuelve a intentarlo o recarga la página.'
            : 'No se pudo finalizar. Revisa tu conexión y vuelve a intentarlo.',
        )
        return
      }
      detener()
      onResultado({ ...(data as Resultado), rechazadas: rechazadas.current })
    },
    [intentoId, onResultado, vaciar, dispositivo, detener],
  )

  // Se calcula contra una hora fija, no restando 1: los celulares frenan los
  // intervalos con la pantalla apagada y el contador se atrasaría.
  useEffect(() => {
    const id = setInterval(() => {
      const r = Math.max(0, Math.ceil((fin - Date.now()) / 1000))
      setRestante(r)
      if (r === 0) void terminar(true)
      if (finPregunta !== null) {
        const rp = Math.max(0, Math.ceil((finPregunta - Date.now()) / 1000))
        setRestantePregunta(rp)
        if (rp === 0) agotada.current()
      }
    }, 1000)
    return () => clearInterval(id)
  }, [fin, finPregunta, terminar])

  const elegir = (opcion: number) => {
    setMarcada(opcion)
    pendiente.current = { pregunta: actual.pregunta.id, opcion }
    persistir()
    void vaciar()
  }

  /**
   * Pasa a la siguiente sin vuelta atrás. Primero debe quedar guardada la actual.
   * `forzado`: se acabó el tiempo de la pregunta; lo no guardado ya no cuenta.
   */
  const siguiente = async (forzado = false) => {
    if (avanzando) return
    setAvanzando(true)
    setErrorFinal(null)
    try {
      await vaciar()
      if (pendiente.current && forzado) {
        // El servidor ya no la aceptaría: se descarta y se avisa con la nota.
        rechazadas.current += 1
        pendiente.current = null
        persistir()
        setErrorGuardado(false)
      }
      if (pendiente.current) {
        setErrorFinal(
          'Tu respuesta no se guardó. Revisa tu conexión y vuelve a intentarlo.',
        )
        return
      }
      const { data, error } = await supabase.rpc('avanzar_recuperacion', {
        p_intento: intentoId,
        p_posicion: actual.posicion,
        p_dispositivo: dispositivo,
      })
      if (error) {
        setErrorFinal('No se pudo avanzar. Revisa tu conexión y vuelve a intentarlo.')
        return
      }
      const r = data as PreguntaEnCurso | Resultado | { estado: 'vencido' }
      if (r.estado === 'vencido') {
        await terminar(true)
      } else if (r.estado === 'finalizado') {
        detener()
        onResultado({ ...r, rechazadas: rechazadas.current })
      } else {
        ajustarTiempo(r.segundos_restantes, r.segundos_pregunta ?? null)
        setActual(r)
        setMarcada(r.respuesta)
        tarjeta.current?.scrollIntoView({ block: 'nearest' })
      }
    } finally {
      setAvanzando(false)
    }
  }

  const total = actual.total_preguntas
  const esUltima = actual.posicion >= total - 1
  const preguntaAgotada = restantePregunta === 0

  // Se acabó el tiempo de la pregunta: pasa sola a la siguiente (o termina si era
  // la última). Una sola vez por pregunta; si falla la red queda el botón.
  const agotada = useRef<() => void>(() => {})
  const yaAgotada = useRef<string | null>(null)
  useEffect(() => {
    agotada.current = () => {
      if (yaAgotada.current === actual.pregunta.id) return
      yaAgotada.current = actual.pregunta.id
      setConfirmar(null)
      if (esUltima) void terminar(true)
      else void siguiente(true)
    }
  })

  // Vibra una vez cuando a la pregunta le quedan 10 segundos (celulares).
  const vibro = useRef<string | null>(null)
  useEffect(() => {
    if (restantePregunta === 10 && vibro.current !== actual.pregunta.id) {
      vibro.current = actual.pregunta.id
      navigator.vibrate?.(200)
    }
  }, [restantePregunta, actual.pregunta.id])

  const bloqueado = finalizando || avanzando || restante === 0 || seguro.bloqueado
  const tiempoPregunta = actual.tiempo_pregunta ?? null
  const nivelPregunta =
    restantePregunta === null
      ? null
      : restantePregunta <= 10
        ? 'critico'
        : tiempoPregunta && restantePregunta <= Math.max(15, tiempoPregunta * 0.3)
          ? 'aviso'
          : 'normal'
  // Lo que se muestra: el reloj de la pregunta (o el general si no tuviera).
  const reloj = restantePregunta ?? restante
  const nivelReloj = nivelPregunta ?? (restante <= 60 ? 'critico' : 'normal')
  const avance =
    total > 0 ? ((actual.posicion + (marcada !== null ? 1 : 0)) / total) * 100 : 0

  return (
    <div data-examen className="relative">
    {/* Imprimir o guardar como PDF da una hoja en blanco. */}
    <style>{'@media print { body { display: none !important; } }'}</style>
    <MarcaDeAgua texto={inicial.marca ?? ''} />
    {seguro.advertencia && (
      <PantallaBloqueo
        advertencia={seguro.advertencia}
        penalizacionMinutos={penalizacion}
        salidas={seguro.salidas}
        onVolver={seguro.volver}
      />
    )}
    <VeloInactividad activo={desvanecerSinMouse}>
    <main className="relative mx-auto w-full max-w-3xl select-none px-4 pb-8 [-webkit-touch-callout:none]">
      <div className="sticky top-0 z-10 -mx-4 mb-4 border-b border-border bg-background/95 px-4 pb-3 pt-3 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{actual.titulo}</p>
            <p className="truncate text-xs text-muted-foreground">
              {actual.max_intentos > 1 &&
                `Oportunidad ${actual.numero} de ${actual.max_intentos} · `}
              Pregunta {actual.posicion + 1} de {total}
              {penalizacion > 0 && seguro.salidas > 0 && (
                <span className="text-red-600 dark:text-red-400">
                  {' '}
                  · {seguro.salidas} salida{seguro.salidas > 1 ? 's' : ''}
                </span>
              )}
            </p>
          </div>
          {/* Solo el reloj de la pregunta: el general queda como tope en el servidor. */}
          <div
            role="timer"
            aria-label="Tiempo de esta pregunta"
            className={`flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-lg font-bold tabular-nums transition-colors ${
              nivelReloj === 'critico'
                ? 'animate-pulse border-red-400 bg-red-50 text-red-600 dark:border-red-800 dark:bg-red-950/40 dark:text-red-400'
                : nivelReloj === 'aviso'
                  ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-400'
                  : 'border-border'
            }`}
          >
            <Timer className="h-4 w-4" />
            {formatTiempo(reloj)}
          </div>
        </div>

        {restantePregunta !== null && (
          <BarraTiempo
            restante={restantePregunta}
            total={tiempoPregunta ?? restantePregunta}
            nivel={nivelReloj}
          />
        )}

        {/* El compañero camina por la barra a medida que se avanza. */}
        <div className="relative mt-6 h-1.5 rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
            style={{ width: `${avance}%` }}
          />
          <div
            data-caminante
            className="absolute -top-[26px] -translate-x-1/2 transition-[left] duration-500 ease-out"
            style={{ left: `clamp(14px, ${avance}%, calc(100% - 14px))` }}
          >
            <CompaneroAnimo
              key={`${actual.posicion}-${marcada ?? 'x'}`}
              indice={0}
              feliz={avance > 0}
              className="h-7 w-7"
            />
          </div>
        </div>
      </div>

      <div className="mb-4 flex items-start gap-3 rounded-xl border border-info/30 bg-info/5 px-4 py-3">
        <Eye className="mt-0.5 h-5 w-5 shrink-0 text-info" />
        <p className="text-sm text-muted-foreground">
          <span className="pointer-coarse:hidden">Pasa el mouse sobre un inciso para leerlo.</span>
          <span className="hidden pointer-coarse:inline">
            Mantén presionado un inciso para leerlo; toque corto para elegirlo.
          </span>{' '}
          {desvanecerSinMouse && (
            <>
              <span className="pointer-coarse:hidden">
                Mantén el mouse en movimiento: si lo dejas quieto, la página se
                desvanece.
              </span>
              <span className="hidden pointer-coarse:inline">
                Si la página se desvanece, toca la pantalla.
              </span>{' '}
            </>
          )}
          <strong className="font-semibold">No hay vuelta atrás.</strong>
        </p>
      </div>

      {penalizacion > 0 && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 dark:border-red-900 dark:bg-red-950/30">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
          <p className="text-sm text-red-700 dark:text-red-400">
            Salir del examen: <strong className="font-semibold">−{penalizacion} min</strong>
          </p>
        </div>
      )}

      {errorGuardado && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            No se pudo guardar tu respuesta. Revisa tu conexión.
          </span>
          <Button size="xs" variant="outline" onClick={() => void vaciar()}>
            Reintentar
          </Button>
        </div>
      )}

      <section
        ref={tarjeta}
        // key: la pregunta nueva entra animada y sin rastros de la anterior.
        key={actual.pregunta.id}
        className="scroll-mt-32 animate-[comp-burbuja_0.25s_ease-out]"
      >
        <Card
          className={`shadow-sm transition-shadow ${
            nivelPregunta === 'critico' && !preguntaAgotada
              ? 'border-red-400 ring-2 ring-red-400/60 dark:border-red-700'
              : 'border-border'
          }`}
        >
          <CardContent className="space-y-3">
            <div className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-bold text-primary">
                {actual.posicion + 1}
              </span>
              <TextoConCodigo
                data-enunciado
                editor
                texto={actual.pregunta.enunciado}
                className="flex-1 pt-0.5 font-medium leading-relaxed"
              />
            </div>
            {actual.pregunta.codigo && (
              <BloqueCodigo codigo={actual.pregunta.codigo} editor />
            )}
            {/* Junto a la pregunta, para que salga en cualquier foto de ella. */}
            <p data-aviso-ia className="text-[10px] leading-snug text-muted-foreground/70">
              {AVISO_IA}
            </p>
            <div className="space-y-2">
              {actual.pregunta.opciones.map((opcion, pos) => (
                <OpcionDifuminada
                  key={pos}
                  nombre={actual.pregunta.id}
                  posicion={pos}
                  texto={opcion}
                  marcada={marcada === pos}
                  bloqueada={bloqueado || preguntaAgotada}
                  onElegir={() => elegir(pos)}
                />
              ))}
            </div>
            <AnimoDePregunta indice={actual.posicion} respuesta={marcada} />
          </CardContent>
        </Card>
      </section>

      {preguntaAgotada && !esUltima && (
        <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm font-medium text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <Timer className="h-4 w-4 shrink-0" />
          Tiempo agotado. Siguiente pregunta...
        </div>
      )}

      {errorFinal && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorFinal}</span>
        </div>
      )}

      <div className="mt-4 flex justify-end">
        {esUltima ? (
          <Button
            onClick={() =>
              restante === 0 ? void terminar(true) : setConfirmar('finalizar')
            }
            disabled={finalizando || avanzando}
            className="w-full gap-2 sm:w-auto"
          >
            <CheckCircle className="h-4 w-4" />
            {finalizando ? 'Finalizando...' : 'Finalizar'}
          </Button>
        ) : (
          <Button
            onClick={() =>
              preguntaAgotada
                ? void siguiente(true)
                : marcada === null
                  ? setConfirmar('pasar')
                  : void siguiente()
            }
            disabled={bloqueado}
            className="w-full gap-2 sm:w-auto"
          >
            {avanzando ? 'Guardando...' : 'Siguiente'}
            <ArrowRight className="h-4 w-4" />
          </Button>
        )}
      </div>

      <AlertDialog
        open={confirmar !== null}
        onOpenChange={(abierto) => {
          if (!abierto) setConfirmar(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmar === 'pasar'
                ? '¿Pasar sin responder?'
                : `¿Finalizar ${nombre}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmar === 'pasar'
                ? 'Esta pregunta contará como incorrecta y no podrás volver a ella.'
                : `${
                    marcada === null
                      ? 'Esta última pregunta contará como incorrecta. '
                      : ''
                  }Después no podrás cambiar tus respuestas.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {confirmar === 'pasar' ? 'Quedarme aquí' : 'Seguir respondiendo'}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (confirmar === 'pasar') void siguiente(preguntaAgotada)
                else void terminar(false)
              }}
            >
              {confirmar === 'pasar' ? 'Pasar' : 'Finalizar'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
    </VeloInactividad>
    </div>
  )
}

/** Barra del tiempo de la pregunta: verde, ámbar cuando queda poco, roja al final. */
function BarraTiempo({
  restante,
  total,
  nivel,
}: {
  restante: number
  total: number
  nivel: 'normal' | 'aviso' | 'critico'
}) {
  const proporcion = total > 0 ? Math.min(1, restante / total) : 0
  const color =
    nivel === 'critico' ? 'bg-red-500' : nivel === 'aviso' ? 'bg-amber-500' : 'bg-emerald-500'
  return (
    <div className={`mt-3 h-2 overflow-hidden rounded-full bg-muted ${nivel === 'critico' ? 'animate-pulse' : ''}`}>
      <div
        className={`h-full rounded-full transition-[width,background-color] duration-1000 ease-linear ${color}`}
        style={{ width: `${proporcion * 100}%` }}
      />
    </div>
  )
}

/** Nota del intento, con cuántas oportunidades le quedan si hay más de una. */
export function PantallaResultado({
  resultado,
  onVolver,
  children,
}: {
  resultado: Resultado
  onVolver: () => void
  /** Aviso extra antes del botón (p. ej. que es la nota final). */
  children?: React.ReactNode
}) {
  const proporcion =
    resultado.total_preguntas > 0
      ? resultado.correctas / resultado.total_preguntas
      : 0
  const quedan = resultado.max_intentos - resultado.intentos_usados
  const notaPerfecta = Number(resultado.mejor_puntos) >= Number(resultado.puntos)
  return (
    <main className="relative mx-auto w-full max-w-md px-4 py-8">
      {proporcion >= 0.5 && <Confeti />}
      <Card className="relative border-border text-center shadow-sm">
        <CardHeader>
          <CompaneroAnimo
            indice={resultado.numero}
            feliz={proporcion > 0}
            className="mx-auto mb-1 h-20 w-20"
          />
          <p className="text-base font-semibold">
            {mensajeDeResultado(proporcion)}
          </p>
          <CardTitle className="text-sm font-medium text-muted-foreground">
            {resultado.titulo}
            {resultado.max_intentos > 1 &&
              ` · oportunidad ${resultado.numero} de ${resultado.max_intentos}`}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-4xl font-bold tabular-nums">
              {Number(resultado.puntos_obtenidos).toFixed(2)}
              <span className="text-lg font-medium text-muted-foreground">
                {' '}
                / {Number(resultado.puntos).toFixed(2)} pts
              </span>
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {resultado.correctas} de {resultado.total_preguntas} respuestas
              correctas (
              {porcentajeAciertos(resultado.correctas, resultado.total_preguntas)}%)
            </p>
          </div>
          {(resultado.rechazadas ?? 0) > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-400">
              {resultado.rechazadas} respuesta(s) llegaron después del límite de
              tiempo y no se contaron.
            </p>
          )}
          {resultado.max_intentos > 1 && (
            <p className="rounded-lg bg-muted px-3 py-2 text-sm">
              Tu nota es la mejor de tus oportunidades:{' '}
              <strong className="tabular-nums">
                {Number(resultado.mejor_puntos).toFixed(2)} pts
              </strong>
              .
              {quedan > 0 && !notaPerfecta && (
                <>
                  {' '}
                  Te queda {quedan} oportunidad{quedan > 1 ? 'es' : ''}.
                </>
              )}
            </p>
          )}
          {(resultado.salidas ?? 0) > 0 && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
              Saliste {resultado.salidas} vez{resultado.salidas === 1 ? '' : 'es'} del examen
              y perdiste {Math.round((resultado.segundos_penalizados ?? 0) / 60)} minutos.
            </p>
          )}
          {children}
          <Button onClick={onVolver} className="w-full">
            Volver
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
