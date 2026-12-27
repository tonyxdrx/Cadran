/**
 * Git Bash marche-t-il vraiment sur ce PC ? Claude Code s'en sert pour ses commandes sous Windows.
 *
 * Il peut être installé et casser à chaque commande : c'est le cas quand Windows impose à tous les
 * programmes une adresse aléatoire (« Mandatory ASLR »), trouvé sous Windows. On l'essaie donc
 * pour de vrai, comme Claude le lance, au lieu de regarder s'il existe.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

export function cheminGitBash(env: NodeJS.ProcessEnv): string | null {
  const candidats = [
    env['CLAUDE_CODE_GIT_BASH_PATH'],
    ...[env['ProgramFiles'], env['LOCALAPPDATA'] && path.join(env['LOCALAPPDATA'], 'Programs')].map((d) => d && path.join(d, 'Git', 'bin', 'bash.exe')),
  ]
  return candidats.find((c): c is string => typeof c === 'string' && existsSync(c)) ?? null
}

/** `$(...)` oblige bash à lancer un second programme : c'est précisément ce qui échoue. */
const ESSAI = ['-l', '-c', 'echo $(/usr/bin/env echo TDECK_OK)']
export function gitBashMarche(bash: string, delai = 15_000, essai: readonly string[] = ESSAI): Promise<boolean> {
  return new Promise((ok) => {
    execFile(bash, [...essai], { timeout: delai, windowsHide: true }, (_e, sortie) => ok(sortie.includes('TDECK_OK')))
  })
}
