'use client'

import { Fragment } from 'react'
import Editor from '@monaco-editor/react'
import { useTheme } from 'next-themes'
import { cn } from '@/lib/utils'

/** Lenguaje por defecto: la materia programa en Python. */
const LENGUAJE_POR_DEFECTO = 'python'

/** Alias de las cercas ```js, ```py... a los nombres que entiende Monaco. */
const ALIAS: Record<string, string> = {
  py: 'python',
  js: 'javascript',
  ts: 'typescript',
  sh: 'shell',
  bash: 'shell',
  'c++': 'cpp',
  'c#': 'csharp',
  cs: 'csharp',
  html: 'html',
  sql: 'sql',
  java: 'java',
  json: 'json',
}

const ALTO_LINEA = 20
const MAX_LINEAS = 18

function PreSimple({ codigo, className }: { codigo: string; className?: string }) {
  return (
    <pre
      className={cn(
        'max-w-full overflow-x-auto rounded-lg border border-border bg-muted px-3 py-2 font-mono text-[13px] leading-relaxed [tab-size:4]',
        className,
      )}
    >
      <code>{codigo}</code>
    </pre>
  )
}

/**
 * Mini editor de solo lectura (Monaco, el de VS Code): resaltado de sintaxis,
 * números de línea y guías de sangría. Mientras carga, o si no hay conexión
 * para traerlo, se ve el código en texto plano.
 *
 * No se puede escribir ni abrir el menú contextual; copiar lo bloquea el modo
 * seguro del examen.
 */
function EditorCodigo({
  codigo,
  lenguaje,
  className,
}: {
  codigo: string
  lenguaje: string
  className?: string
}) {
  const { resolvedTheme } = useTheme()
  const lineas = codigo.split('\n').length
  const alto = Math.min(lineas, MAX_LINEAS) * ALTO_LINEA + 16

  return (
    <div
      className={cn('max-w-full overflow-hidden rounded-lg border border-border', className)}
      style={{ height: alto }}
    >
      <Editor
        height={alto}
        language={lenguaje}
        value={codigo}
        theme={resolvedTheme === 'dark' ? 'vs-dark' : 'light'}
        loading={<PreSimple codigo={codigo} className="h-full rounded-none border-0" />}
        options={{
          readOnly: true,
          domReadOnly: true,
          contextmenu: false,
          minimap: { enabled: false },
          lineNumbers: 'on',
          lineNumbersMinChars: 3,
          lineDecorationsWidth: 8,
          glyphMargin: false,
          folding: false,
          fontSize: 13,
          lineHeight: ALTO_LINEA,
          padding: { top: 8, bottom: 8 },
          tabSize: 4,
          scrollBeyondLastLine: false,
          automaticLayout: true,
          renderLineHighlight: 'none',
          occurrencesHighlight: 'off',
          selectionHighlight: false,
          matchBrackets: 'never',
          links: false,
          hover: { enabled: false },
          quickSuggestions: false,
          dragAndDrop: false,
          overviewRulerLanes: 0,
          hideCursorInOverviewRuler: true,
          guides: { indentation: true },
          // La rueda del mouse sigue moviendo la página si el código no tiene scroll.
          scrollbar: {
            alwaysConsumeMouseWheel: false,
            verticalScrollbarSize: 8,
            horizontalScrollbarSize: 8,
          },
        }}
      />
    </div>
  )
}

/**
 * Bloque de código. Con `editor` se muestra en el mini editor; sin él (listas
 * largas, incisos difuminados) en texto monoespaciado, que es mucho más liviano.
 */
export function BloqueCodigo({
  codigo,
  className,
  lenguaje,
  editor = false,
}: {
  codigo: string
  className?: string
  /** Nombre o alias (py, js, cpp...). Por defecto Python. */
  lenguaje?: string
  editor?: boolean
}) {
  if (!editor) return <PreSimple codigo={codigo} className={className} />
  const l = (lenguaje || LENGUAJE_POR_DEFECTO).toLowerCase()
  return <EditorCodigo codigo={codigo} lenguaje={ALIAS[l] ?? l} className={className} />
}

/** `codigo` dentro de una línea. */
function ConCodigoEnLinea({ texto }: { texto: string }) {
  return texto.split(/(`[^`\n]+`)/g).map((parte, i) =>
    /^`[^`\n]+`$/.test(parte) ? (
      <code
        key={i}
        className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]"
      >
        {parte.slice(1, -1)}
      </code>
    ) : (
      <Fragment key={i}>{parte}</Fragment>
    ),
  )
}

/**
 * Texto de una pregunta o inciso. Respeta los saltos de línea y muestra como
 * código los bloques ```...``` y los fragmentos `entre comillas invertidas`.
 * React escapa todo: un `<script>` del banco se ve como texto, no se ejecuta.
 */
export function TextoConCodigo({
  texto,
  className,
  editor = false,
  ...resto
}: {
  texto: string
  className?: string
  /** Bloques ``` en el mini editor (enunciados) en vez de texto plano. */
  editor?: boolean
} & React.HTMLAttributes<HTMLDivElement> & {
    'data-enunciado'?: boolean
  }) {
  const partes = texto.split(/(```[\s\S]*?```)/g).filter((p) => p !== '')
  return (
    <div {...resto} className={cn('min-w-0 space-y-2', className)}>
      {partes.map((parte, i) => {
        const bloque = parte.match(/^```([\w+#.-]*)\n?([\s\S]*?)\n?```$/)
        if (bloque) {
          return (
            <BloqueCodigo key={i} codigo={bloque[2]} lenguaje={bloque[1]} editor={editor} />
          )
        }
        const limpio = parte.replace(/^\n+|\n+$/g, '')
        if (!limpio) return null
        return (
          <p key={i} className="whitespace-pre-wrap break-words">
            <ConCodigoEnLinea texto={limpio} />
          </p>
        )
      })}
    </div>
  )
}
