'use client'

/**
 * Inscritos a un examen de liberación: dispositivo registrado, desde dónde lo
 * rindieron, nota y señales para detectar que lo rindió otra persona.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import {
  supabase,
  unoDe,
  EventoExamen,
  LiberacionInscripcionRow,
  RecuperacionIntentoRow,
  RecuperacionRow,
} from '@/lib/supabase'
import { formatFechaHora } from '@/lib/fecha'
import { porcentajeAciertos } from '@/lib/recuperacion'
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
import { AlertCircle, AlertTriangle, Download, Smartphone } from 'lucide-react'

type Estudiante = {
  nombre: string
  apellido: string
  ci: string | null
  ru: string | null
  paralelo: string | null
}

type Inscrito = Omit<LiberacionInscripcionRow, 'dispositivo_hash'> & {
  pendiente: boolean
  estudiante: Estudiante | null
  intento: RecuperacionIntentoRow | null
  alertas: string[]
}

type Accion = { tipo: 'liberar' | 'anular' | 'reiniciar'; fila: Inscrito }

const nombreDe = (e: Estudiante | null) => (e ? `${e.apellido} ${e.nombre}` : '-')

/** Avisos que no penalizan pero conviene revisar, con cómo se describen. */
const SOSPECHAS: Partial<Record<EventoExamen['motivo'], (n: number) => string>> = {
  webdriver: () => 'Navegador manejado por un programa (bot o automatización)',
  muy_rapido: (n) => `Respondió ${n} pregunta(s) en menos de 1 segundo`,
  devtools: (n) => `Intentó abrir herramientas de desarrollador o ver el código (${n})`,
  captura: (n) => `Intentó capturar la pantalla (${n})`,
  copiar: (n) => `Intentó copiar texto (${n})`,
  impresion: (n) => `Intentó imprimir o guardar la página (${n})`,
}

/** Salidas cobradas, agrupadas por cómo salió. */
const SALIDA: Partial<Record<EventoExamen['motivo'], string>> = {
  pestana: 'cambió de pestaña o app',
  ventana: 'dejó la ventana',
  pantalla_completa: 'salió de pantalla completa',
  atras: 'volvió atrás',
  reingreso: 'recargó o volvió a abrir',
}

function alertasDeEventos(intento: RecuperacionIntentoRow | null): string[] {
  if (!intento) return []
  const eventos = intento.eventos ?? []
  const alertas: string[] = []
  if (intento.salidas > 0) {
    const formas = new Map<string, number>()
    eventos
      .filter((e) => e.penalizado && SALIDA[e.motivo])
      .forEach((e) => formas.set(SALIDA[e.motivo]!, (formas.get(SALIDA[e.motivo]!) ?? 0) + 1))
    alertas.push(
      `Salió ${intento.salidas} vez/veces (−${Math.round(intento.segundos_penalizados / 60)} min): ${[
        ...formas,
      ]
        .map(([f, n]) => `${f} ×${n}`)
        .join(', ')}`,
    )
  }
  const cuenta = new Map<EventoExamen['motivo'], number>()
  eventos.forEach((e) => cuenta.set(e.motivo, (cuenta.get(e.motivo) ?? 0) + 1))
  cuenta.forEach((n, motivo) => {
    const texto = SOSPECHAS[motivo]
    if (texto) alertas.push(texto(n))
  })
  return alertas
}

export function PanelInscritos({
  rec,
  onCambio,
}: {
  rec: RecuperacionRow
  onCambio: () => Promise<void>
}) {
  const [filas, setFilas] = useState<Inscrito[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [accion, setAccion] = useState<Accion | null>(null)

  const cargar = useCallback(async () => {
    const [ins, int] = await Promise.all([
      supabase
        .from('liberacion_inscripciones')
        .select(
          'id, examen_id, estudiante_id, dispositivo_hash, huella, dispositivo, ip, inscrito_en, dispositivo_registrado_en, estudiante:estudiantes(nombre, apellido, ci, ru, paralelo)',
        )
        .eq('examen_id', rec.id),
      supabase
        .from('recuperacion_intentos')
        .select(
          'id, recuperacion_id, estudiante_id, numero, iniciado_en, vence_en, finalizado_en, correctas, total_preguntas, puntos_obtenidos, dispositivo, ip, huella_coincide, salidas, segundos_penalizados, eventos',
        )
        .eq('recuperacion_id', rec.id),
    ])
    setCargando(false)
    if (ins.error || int.error) {
      setError((ins.error ?? int.error)?.message ?? 'Error al cargar.')
      return
    }
    const intentos = (int.data ?? []) as RecuperacionIntentoRow[]
    const base: Inscrito[] = (ins.data ?? []).map((f) => {
      const { dispositivo_hash, estudiante, ...resto } = f
      return {
        ...resto,
        pendiente: dispositivo_hash === null,
        estudiante: unoDe(estudiante) as Estudiante | null,
        intento:
          intentos
            .filter((i) => i.estudiante_id === f.estudiante_id)
            .sort((a, b) => b.numero - a.numero)[0] ?? null,
        alertas: [] as string[],
      }
    })

    // Misma huella en dos inscritos: probablemente el mismo equipo con otra cuenta
    // y otro navegador. No es prueba, pero vale revisarlo.
    const porHuella = new Map<string, Inscrito[]>()
    base.forEach((f) => {
      if (f.huella) porHuella.set(f.huella, [...(porHuella.get(f.huella) ?? []), f])
    })
    base.forEach((f) => {
      if (f.pendiente) f.alertas.push('Dispositivo liberado: falta registrar uno nuevo')
      f.alertas.push(...alertasDeEventos(f.intento))
      if (f.intento?.huella_coincide === false) {
        f.alertas.push('Empezó desde un equipo con otra huella que la registrada')
      }
      if (f.intento?.ip && f.ip && f.intento.ip !== f.ip) {
        f.alertas.push('Empezó desde otra IP que la de inscripción')
      }
      const mismos: Inscrito[] = (f.huella && porHuella.get(f.huella)) || []
      if (mismos.length > 1) {
        f.alertas.push(
          `Mismo tipo de equipo que ${mismos
            .filter((o) => o.id !== f.id)
            .map((o) => nombreDe(o.estudiante))
            .join(', ')}`,
        )
      }
    })
    setFilas(
      base.sort((a, b) => nombreDe(a.estudiante).localeCompare(nombreDe(b.estudiante))),
    )
  }, [rec.id])

  useEffect(() => {
    const init = async () => {
      await cargar()
    }
    init()
  }, [cargar])

  const resumen = useMemo(() => {
    const rendidos = filas.filter((f) => f.intento?.finalizado_en).length
    const conAlertas = filas.filter((f) => f.alertas.length > 0).length
    return { rendidos, conAlertas }
  }, [filas])

  const ejecutar = async () => {
    if (!accion) return
    const { tipo, fila } = accion
    setAccion(null)
    setError(null)
    const { error: err } =
      tipo === 'liberar'
        ? await supabase
            .from('liberacion_inscripciones')
            .update({ dispositivo_hash: null })
            .eq('id', fila.id)
        : tipo === 'anular'
          ? await supabase.from('liberacion_inscripciones').delete().eq('id', fila.id)
          : await supabase
              .from('recuperacion_intentos')
              .delete()
              .eq('recuperacion_id', rec.id)
              .eq('estudiante_id', fila.estudiante_id)
    if (err) {
      setError(err.message)
      return
    }
    await Promise.all([cargar(), onCambio()])
  }

  const exportar = () => {
    const hoja = XLSX.utils.json_to_sheet(
      filas.map((f, i) => ({
        Nro: i + 1,
        Estudiante: nombreDe(f.estudiante),
        CI: f.estudiante?.ci ?? '',
        RU: f.estudiante?.ru ?? '',
        Paralelo: f.estudiante?.paralelo ?? '',
        Inscrito: formatFechaHora(f.inscrito_en),
        'Dispositivo registrado': f.pendiente ? 'Liberado' : (f.dispositivo ?? ''),
        'IP inscripción': f.ip ?? '',
        Aciertos: f.intento?.finalizado_en
          ? `${f.intento.correctas}/${f.intento.total_preguntas}`
          : f.intento
            ? 'En curso'
            : 'No rindió',
        Nota: f.intento?.puntos_obtenidos ?? 0,
        Salidas: f.intento?.salidas ?? 0,
        'Minutos perdidos': Math.round((f.intento?.segundos_penalizados ?? 0) / 60),
        'Dispositivo al rendir': f.intento?.dispositivo ?? '',
        'IP al rendir': f.intento?.ip ?? '',
        Alertas: f.alertas.join('; '),
      })),
    )
    const libro = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(libro, hoja, 'Liberación')
    XLSX.writeFile(libro, `liberacion-${rec.titulo.replace(/[^\w-]+/g, '_')}.xlsx`)
  }

  return (
    <div className="space-y-3 border-t pt-4">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {cargando ? (
        <p className="text-sm text-muted-foreground">Cargando...</p>
      ) : filas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía nadie se inscribió.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">
              {filas.length} inscrito(s) · {resumen.rendidos} rindieron
              {resumen.conAlertas > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  {' '}
                  · {resumen.conAlertas} con alertas para revisar
                </span>
              )}
            </p>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={exportar}>
              <Download className="h-4 w-4" />
              Exportar Excel
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Estudiante</th>
                  <th className="py-2 pr-3 font-medium">Dispositivo registrado</th>
                  <th className="py-2 pr-3 font-medium">Examen</th>
                  <th className="py-2 pr-3 font-medium">Nota</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {filas.map((f) => (
                  <tr key={f.id} className="border-b align-top last:border-0">
                    <td className="py-2 pr-3">
                      <p className="font-medium">{nombreDe(f.estudiante)}</p>
                      <p className="text-xs text-muted-foreground">
                        Paralelo {f.estudiante?.paralelo ?? '-'} · inscrito el{' '}
                        {formatFechaHora(f.inscrito_en)}
                      </p>
                      {f.alertas.length > 0 && (
                        <ul className="mt-1 space-y-0.5">
                          {f.alertas.map((a) => (
                            <li
                              key={a}
                              className="flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400"
                            >
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              {a}
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {f.pendiente ? (
                        <span className="text-muted-foreground">Liberado, sin registrar</span>
                      ) : (
                        <>
                          <p className="flex items-center gap-1">
                            <Smartphone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            {f.dispositivo ?? 'Sin descripción'}
                          </p>
                          <p className="text-muted-foreground">
                            {formatFechaHora(f.dispositivo_registrado_en)}
                            {f.ip && ` · IP ${f.ip}`}
                          </p>
                        </>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {!f.intento ? (
                        <span className="text-muted-foreground">No lo rindió</span>
                      ) : (
                        <>
                          <p className="tabular-nums">
                            {f.intento.finalizado_en
                              ? `${f.intento.correctas}/${f.intento.total_preguntas} · ${porcentajeAciertos(f.intento.correctas ?? 0, f.intento.total_preguntas ?? 0)}%`
                              : 'En curso'}
                          </p>
                          <p className="text-muted-foreground">
                            {formatFechaHora(f.intento.iniciado_en)}
                            {f.intento.ip && ` · IP ${f.intento.ip}`}
                          </p>
                        </>
                      )}
                    </td>
                    <td className="py-2 pr-3 font-semibold tabular-nums">
                      {f.intento?.puntos_obtenidos == null
                        ? '-'
                        : `${Number(f.intento.puntos_obtenidos).toFixed(2)} / ${Number(rec.puntos).toFixed(2)}`}
                    </td>
                    <td className="py-2 text-right">
                      <div className="flex flex-col items-end gap-1">
                        {!f.pendiente && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setAccion({ tipo: 'liberar', fila: f })}
                          >
                            Liberar dispositivo
                          </Button>
                        )}
                        {f.intento && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => setAccion({ tipo: 'reiniciar', fila: f })}
                          >
                            Reiniciar examen
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setAccion({ tipo: 'anular', fila: f })}
                        >
                          Anular inscripción
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            La huella es una combinación de pantalla, sistema, zona horaria e idioma: dos
            celulares del mismo modelo pueden coincidir, así que las alertas son para
            revisar, no una prueba.
          </p>
        </>
      )}

      <AlertDialog
        open={accion !== null}
        onOpenChange={(abierto) => {
          if (!abierto) setAccion(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {accion?.tipo === 'liberar'
                ? '¿Liberar el dispositivo?'
                : accion?.tipo === 'reiniciar'
                  ? '¿Reiniciar el examen?'
                  : '¿Anular la inscripción?'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {nombreDe(accion?.fila.estudiante ?? null)}
              {accion?.tipo === 'liberar'
                ? ' ya no podrá rendir desde el dispositivo registrado. La próxima vez que abra Liberación deberá registrar el dispositivo desde el que va a rendir. Úsalo si perdió el celular o borró los datos del navegador.'
                : accion?.tipo === 'reiniciar'
                  ? ' perderá sus respuestas y su nota del examen, y podrá volver a rendirlo. Sigue inscrito: sus notas anteriores siguen en 0.'
                  : ' deja de estar inscrito: se borra su examen si lo rindió y recupera sus notas anteriores tal como estaban.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => void ejecutar()}>
              {accion?.tipo === 'liberar'
                ? 'Liberar'
                : accion?.tipo === 'reiniciar'
                  ? 'Reiniciar'
                  : 'Anular'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
