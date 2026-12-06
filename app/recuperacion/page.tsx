'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { formatFechaHora } from '@/lib/fecha'
import { CompaneroAnimo } from '@/components/companero-animo'
import { precargarEditor, rutaExamen } from '@/lib/examen-sesion'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { AlertCircle, CalendarClock, ClipboardCheck } from 'lucide-react'

type ItemLista = {
  id: string
  titulo: string
  puntos: number
  duracion_minutos: number
  /** Minutos que cuesta cada salida; 0 = sin modo seguro. */
  penalizacion_minutos: number
  fecha_limite: string | null
  total_preguntas: number
  max_intentos: number
  intentos_usados: number
  mejor_puntos: number | null
  estado: 'disponible' | 'en_curso' | 'finalizado' | 'vencida'
}

export default function RecuperacionPage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [lista, setLista] = useState<ItemLista[]>([])
  const [error, setError] = useState<string | null>(null)
  const [iniciando, setIniciando] = useState<string | null>(null)

  // El editor de código se descarga mientras mira la lista.
  useEffect(() => precargarEditor(), [])

  const cargarLista = useCallback(async () => {
    const { data, error: rpcError } = await supabase.rpc('mis_recuperaciones')
    if (rpcError) {
      console.error(rpcError)
      setError('No se pudieron cargar las recuperaciones.')
      return
    }
    setLista((data ?? []) as ItemLista[])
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
          router.push('/recuperacion/admin')
          return
        }
        if (roleData?.rol !== 'estudiante' && roleData?.rol !== 'delegado') {
          router.push('/dashboard')
          return
        }

        await cargarLista()
      } catch (err) {
        console.error(err)
      } finally {
        setLoading(false)
      }
    }
    init()
  }, [router, cargarLista])

  /** A la sala de espera del examen: instrucciones y botón para empezar. */
  const abrir = (item: ItemLista) => {
    setIniciando(item.id)
    router.push(rutaExamen('recuperacion', item.id))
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

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:py-8">
      <div className="mb-6">
        <div className="mb-1 flex items-center gap-3">
          <div className="shrink-0 rounded-xl bg-info/10 p-2 sm:p-2.5">
            <ClipboardCheck className="h-5 w-5 text-info sm:h-6 sm:w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Recuperación
          </h1>
        </div>
        <p className="ml-11 text-sm text-muted-foreground sm:ml-14">
          Cuestionarios de selección múltiple con tiempo límite. Tu nota depende
          del porcentaje de aciertos: con el 100% obtienes todos los puntos.
        </p>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-600 dark:border-red-800 dark:bg-red-950/30 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {lista.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No hay recuperaciones disponibles por ahora.
        </p>
      ) : (
        <div className="space-y-3">
          {lista.map((item, i) => {
            const usadas = Number(item.intentos_usados)
            return (
              <Card key={item.id} className="border-border shadow-sm">
                <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3">
                    <CompaneroAnimo indice={i} className="h-11 w-11" />
                    <div className="min-w-0">
                      <p className="font-semibold">{item.titulo}</p>
                      <p className="text-sm text-muted-foreground">
                        {item.total_preguntas} preguntas · {item.duracion_minutos}{' '}
                        min · vale {Number(item.puntos).toFixed(2)} pts
                      </p>
                      {item.fecha_limite && (
                        <p className="flex items-center gap-1 text-xs text-muted-foreground">
                          <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                          Hasta el {formatFechaHora(item.fecha_limite)}
                        </p>
                      )}
                      {item.estado !== 'vencida' && (
                        <p className="text-xs text-muted-foreground">
                          {item.max_intentos > 1
                            ? `Oportunidades usadas: ${usadas} de ${item.max_intentos}${
                                item.mejor_puntos !== null
                                  ? ` · tu mejor nota: ${Number(item.mejor_puntos).toFixed(2)} pts`
                                  : ''
                              }`
                            : usadas > 0
                              ? 'Ya usaste tu oportunidad'
                              : 'Tienes una sola oportunidad'}
                        </p>
                      )}
                    </div>
                  </div>
                  {item.estado === 'vencida' ? (
                    <p className="shrink-0 text-sm font-semibold text-muted-foreground">
                      Plazo vencido
                    </p>
                  ) : item.estado === 'finalizado' ? (
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                      {Number(item.mejor_puntos ?? 0).toFixed(2)} /{' '}
                      {Number(item.puntos).toFixed(2)} pts
                    </p>
                  ) : (
                    <Button
                      disabled={iniciando !== null}
                      onClick={() => abrir(item)}
                      className="w-full shrink-0 sm:w-auto"
                    >
                      {iniciando === item.id
                        ? 'Abriendo...'
                        : item.estado === 'en_curso'
                          ? 'Continuar'
                          : usadas > 0
                            ? 'Usar otra oportunidad'
                            : 'Comenzar'}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

    </main>
  )
}
