/** Ouvre un outil seul, dans sa propre fenêtre de commande Windows. */
import { spawn, type ChildProcess } from 'node:child_process'

export function ouvrirConsole(relais: string, o: { programme: string; args: readonly string[]; env: Record<string, string>; dossier: string }): ChildProcess | null {
  if (process.platform !== 'win32') return null
  // « start » crée la fenêtre. La commande passe par l'environnement : ses guillemets ne survivraient pas à cmd.
  return spawn('cmd.exe', ['/d', '/s', '/c', `"start "TDeck" "${relais}" ouvrir"`], {
    cwd: o.dossier, env: { ...o.env, TDECK_OUVRIR: JSON.stringify([o.programme, ...o.args]) }, windowsHide: true, windowsVerbatimArguments: true, stdio: 'ignore',
  })
}
