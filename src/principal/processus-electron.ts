/** Le processus des terminaux, démarré par Electron. */
import { utilityProcess } from 'electron'
import type { Nouvelle } from '../partage/terminaux.ts'
import type { Processus } from './terminaux.ts'

export function demarrerTerminaux(fichier: string): Processus {
  const p = utilityProcess.fork(fichier, [], { serviceName: 'Terminaux TDeck', stdio: 'ignore' })
  // Sans écouteur, un arrêt anormal du processus deviendrait une erreur de toute l'app.
  p.on('error', () => {})
  return {
    envoyer: (o) => {
      try {
        p.postMessage(o)
      } catch {
        // Il vient de tomber : l'arrêt est annoncé juste après.
      }
    },
    surNouvelle: (f) => void p.on('message', (m: Nouvelle) => f(m)),
    surArret: (f) => void p.once('exit', () => f()),
    arreter: () => void p.kill(),
  }
}
