/**
 * Trouve le vrai programme (.exe) d'un outil.
 *
 * npm installe souvent un raccourci `.cmd`. Le lancer passerait par cmd.exe, qui interprète %, & et |
 * et coupe une consigne à la première ligne. On cherche donc l'exécutable derrière le raccourci.
 */
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'

export type Outil = 'claude' | 'codex' | 'agy'

const PAQUETS: Record<Outil, { groupe: string; debut: string } | null> = {
  claude: { groupe: '@anthropic-ai', debut: 'claude-code' },
  codex: { groupe: '@openai', debut: 'codex' },
  agy: null,
}

export function trouverProgramme(outil: Outil, chemins: string, windows = process.platform === 'win32'): string | null {
  const dossiers = chemins
    .split(windows ? ';' : ':')
    .map((d) => d.trim().replace(/^"(.*)"$/, '$1'))
    .filter((d) => path.isAbsolute(d))
  for (const dossier of dossiers) {
    const direct = path.join(dossier, windows ? `${outil}.exe` : outil)
    if (existsSync(direct)) return direct
    if (windows && existsSync(path.join(dossier, `${outil}.cmd`))) {
      const vrai = derriereRaccourci(outil, dossier)
      if (vrai !== null) return vrai
    }
  }
  return null
}

function derriereRaccourci(outil: Outil, dossier: string): string | null {
  const paquet = PAQUETS[outil]
  if (paquet === null) return null
  // Installation globale : le raccourci est à côté de node_modules. Locale : il est dans node_modules/.bin.
  for (const racine of [path.join(dossier, 'node_modules'), path.dirname(dossier)]) {
    const groupe = path.join(racine, paquet.groupe)
    for (const nom of lister(groupe)) {
      if (!nom.startsWith(paquet.debut)) continue
      const trouve = chercher(path.join(groupe, nom), `${outil}.exe`, 8)
      if (trouve !== null) return trouve
    }
  }
  return null
}

function chercher(dossier: string, fichier: string, profondeur: number): string | null {
  const contenu = lister(dossier)
  if (contenu.some((n) => n.toLowerCase() === fichier)) return path.join(dossier, fichier)
  if (profondeur === 0) return null
  for (const nom of contenu) {
    if (nom.startsWith('.')) continue
    const trouve = chercher(path.join(dossier, nom), fichier, profondeur - 1)
    if (trouve !== null) return trouve
  }
  return null
}

function lister(dossier: string): string[] {
  try {
    return readdirSync(dossier).sort()
  } catch {
    return [] // absent, ou un fichier
  }
}
