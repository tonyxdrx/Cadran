/**
 * Le processus des terminaux : il tient les fenêtres et rien d'autre.
 * Séparé de l'app pour qu'un défaut de node-pty n'emporte ni l'historique ni l'écran.
 */
import type { Nouvelle, Ordre } from '../partage/terminaux.ts'
import { Fenetre } from './fenetre.ts'

/** Un agent bavard envoie des milliers de petits morceaux : on les regroupe. */
const REGROUPER_MS = 8

export function servirTerminaux(envoyer: (n: Nouvelle) => void): (ordre: Ordre) => void {
  const fenetres = new Map<string, Fenetre>()

  const ouvrir = (id: string, demande: Extract<Ordre, { type: 'ouvrir' }>['demande']): void => {
    if (fenetres.has(id)) return envoyer({ type: 'refusee', id, erreur: `Fenêtre déjà ouverte : ${id}` })
    let texte = ''
    let minuterie: ReturnType<typeof setTimeout> | undefined
    const vider = (): void => {
      clearTimeout(minuterie)
      minuterie = undefined
      if (texte !== '') {
        annoncerPid()
        envoyer({ type: 'texte', id, texte })
      }
      texte = ''
    }
    // Sous Windows, le numéro du programme n'est connu qu'après l'ouverture : il vaut 0 d'abord. Au premier texte, il est là.
    let pid = 0
    const annoncerPid = (): void => {
      const vrai = fenetres.get(id)?.pid ?? 0
      if (vrai === pid) return
      pid = vrai
      envoyer({ type: 'ouverte', id, pid })
    }
    try {
      const f = new Fenetre({
        ...demande,
        surTexte: (t) => {
          texte += t
          minuterie ??= setTimeout(vider, REGROUPER_MS)
        },
        surFin: (code) => {
          vider() // les derniers mots avant l'annonce de la fin
          fenetres.delete(id)
          envoyer({ type: 'finie', id, code })
        },
      })
      fenetres.set(id, f)
      pid = f.pid
      envoyer({ type: 'ouverte', id, pid })
    } catch (e) {
      envoyer({ type: 'refusee', id, erreur: (e as Error).message })
    }
  }

  return (ordre) => {
    const f = fenetres.get(ordre.id)
    switch (ordre.type) {
      case 'ouvrir':
        return ouvrir(ordre.id, ordre.demande)
      case 'ecrire':
        return void f?.ecrire(ordre.texte)
      case 'redimensionner':
        return f?.redimensionner(ordre.colonnes, ordre.lignes)
      case 'fermer':
        if (!f) return envoyer({ type: 'fermee', id: ordre.id, confirmee: true })
        return void f.fermer().then((confirmee) => envoyer({ type: 'fermee', id: ordre.id, confirmee }))
    }
  }
}
