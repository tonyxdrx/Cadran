/** Lance une commande du projet (installer, tester), avec un délai, et ferme tout ce qu'elle a ouvert. */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { dossierTemporaire, type ResultatCommande } from './git.ts'

/** Seule la fin d'une sortie dit ce qui a échoué. */
const SORTIE_GARDEE = 200_000

/** Ses propres fichiers temporaires, donc aussi les caches que les outils de test y rangent. */
export function varsTemporaires(dossier: string): Record<string, string> {
  const d = dossierTemporaire(dossier)
  mkdirSync(d, { recursive: true })
  return { TMP: d, TEMP: d, TMPDIR: d }
}

export function executer(commande: string, dossier: string, delaiMs: number, relais: string | null, env: NodeJS.ProcessEnv = process.env): Promise<ResultatCommande> {
  return new Promise((ok) => {
    const windows = process.platform === 'win32'
    const [programme, args] = windows
      ? [relais ?? (env['ComSpec'] ?? 'cmd.exe'), [...(relais === null ? [] : ['lancer', env['ComSpec'] ?? 'C:\\Windows\\System32\\cmd.exe']), '/d', '/s', '/c', `"${commande}"`]]
      : ['/bin/sh', ['-c', commande]]
    let sortie = ''
    const temporaire = varsTemporaires(dossier)
    let delaiDepasse = false
    // « CI » : les outils de test s'arrêtent alors après un passage, au lieu de surveiller les fichiers.
    const p = spawn(programme, args, { cwd: dossier, env: { ...env, ...temporaire, CI: '1', FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: !windows, windowsVerbatimArguments: windows })
    const recevoir = (d: Buffer): void => void (sortie = (sortie + d.toString('utf8')).slice(-SORTIE_GARDEE))
    p.stdout.on('data', recevoir)
    p.stderr.on('data', recevoir)
    const m = setTimeout(() => {
      delaiDepasse = true
      arreter()
    }, delaiMs)
    const arreter = (): void => {
      try {
        // Sous Windows, tuer le relais ferme tout son groupe ; ailleurs, on tue le groupe nous-mêmes.
        if (windows) p.kill('SIGKILL')
        else process.kill(-p.pid!, 'SIGKILL')
      } catch {
        // Déjà fini.
      }
    }
    let fini = false
    const finir = (code: number | null, plus = ''): void => {
      if (fini) return
      fini = true
      clearTimeout(m)
      arreter() // un serveur lancé par les tests ne doit pas survivre
      ok({ code, sortie: sortie + plus, delaiDepasse })
    }
    p.on('error', (e) => finir(null, e.message))
    p.on('close', (code) => finir(code))
    // Un programme laissé derrière peut garder la sortie ouverte : la fin de la commande suffit.
    p.on('exit', (code) => setTimeout(() => finir(code), 500))
  })
}
