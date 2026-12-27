/**
 * Un agent silencieux attend-il la fin d'une commande qu'il a lancée (tests, compilation) ?
 * On regarde les programmes descendus de sa fenêtre, une seule fois, quand le doute se présente.
 */
import { execFile } from 'node:child_process'

export interface Programme { readonly pid: number; readonly parent: number; readonly debut: number; readonly nom: string }

/** L'outil lui-même démarre dans ce délai ; ce qui vient après, c'est l'agent qui l'a lancé. */
const DEMARRAGE_MS = 30_000
/** Toujours là, sans être un travail : la fenêtre du terminal et le lien avec l'app. */
const A_IGNORER = /^(conhost|openconsole|relais)(\.exe)?$/i

export function aUneCommande(programmes: readonly Programme[], racine: number, lanceA: number): boolean {
  const enfants = new Map<number, Programme[]>()
  for (const p of programmes) enfants.set(p.parent, [...(enfants.get(p.parent) ?? []), p])
  const vus = new Set<number>()
  const file = [racine]
  for (let pid = file.pop(); pid !== undefined; pid = file.pop()) {
    if (vus.has(pid)) continue
    vus.add(pid)
    for (const e of enfants.get(pid) ?? []) {
      if (e.debut > lanceA + DEMARRAGE_MS && !A_IGNORER.test(e.nom)) return true
      file.push(e.pid)
    }
  }
  return false
}

const REQUETE = 'Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()) $($_.Name)" }'

/** `null` : impossible à savoir. */
export function programmes(): Promise<Programme[] | null> {
  const windows = process.platform === 'win32'
  const [outil, args] = windows ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(REQUETE, 'utf16le').toString('base64')]] : ['ps', ['-eo', 'pid=,ppid=,etimes=,comm=']]
  const maintenant = Date.now()
  return new Promise((ok) => {
    execFile(outil, args, { timeout: 20_000, windowsHide: true, maxBuffer: 8 << 20 }, (e, sortie) => {
      if (e !== null) return ok(null)
      ok(sortie.split('\n').flatMap((l) => {
        const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(l)
        return m === null ? [] : [{ pid: Number(m[1]), parent: Number(m[2]), debut: windows ? Number(m[3]) : maintenant - Number(m[3]) * 1000, nom: m[4]! }]
      }))
    })
  })
}
