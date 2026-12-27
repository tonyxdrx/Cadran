/**
 * Côté app : ouvre des fenêtres dans le processus des terminaux.
 *
 * Si ce processus tombe, le relais ferme les outils ; ici, chaque fenêtre est annoncée finie, une seule
 * fois. La prochaine ouverture démarre un nouveau processus. Rien ne se bloque en silence.
 */
import type { Demande, Nouvelle, Ordre } from '../partage/terminaux.ts'

/** Le strict nécessaire d'`utilityProcess`, pour pouvoir l'essayer sans Electron. */
export interface Processus {
  envoyer: (ordre: Ordre) => void
  surNouvelle: (f: (n: Nouvelle) => void) => void
  surArret: (f: () => void) => void
  arreter: () => void
}

export interface Suivi {
  surTexte: (texte: string) => void
  /** Une seule fois. `null` : fin sans code connu (processus des terminaux tombé, ou ouverture refusée). */
  surFin: (code: number | null, erreur?: string) => void
}

/** Un peu plus que les deux délais de grâce de `Fenetre.fermer`. */
const FERMETURE_MAX_MS = 8000

export class Poignee {
  readonly id: string
  readonly #envoyer: (ordre: Ordre) => void
  readonly #suivi: Suivi
  #vivante = true
  #fermeture: Promise<boolean> | undefined
  #confirmer: ((ok: boolean) => void) | undefined
  pid: number | undefined

  constructor(id: string, suivi: Suivi, envoyer: (ordre: Ordre) => void) {
    this.id = id
    this.#suivi = suivi
    this.#envoyer = envoyer
  }

  get vivante(): boolean {
    return this.#vivante
  }

  ecrire(texte: string): boolean {
    if (this.#vivante) this.#envoyer({ type: 'ecrire', id: this.id, texte })
    return this.#vivante
  }

  redimensionner(colonnes: number, lignes: number): void {
    if (this.#vivante) this.#envoyer({ type: 'redimensionner', id: this.id, colonnes, lignes })
  }

  /** Vrai si la fin est confirmée. */
  fermer(): Promise<boolean> {
    if (!this.#vivante) return Promise.resolve(true)
    this.#fermeture ??= new Promise<boolean>((ok) => {
      const m = setTimeout(() => ok(false), FERMETURE_MAX_MS)
      this.#confirmer = (v) => {
        clearTimeout(m)
        ok(v)
      }
      this.#envoyer({ type: 'fermer', id: this.id })
    })
    return this.#fermeture
  }

  /** Réservé à `Terminaux`. */
  recevoir(n: Nouvelle): void {
    if (n.type === 'ouverte') this.pid = n.pid
    else if (n.type === 'texte') this.#suivi.surTexte(n.texte)
    else if (n.type === 'finie') this.finir(n.code)
    else if (n.type === 'refusee') this.finir(null, n.erreur)
    else this.#confirmer?.(n.confirmee)
  }

  finir(code: number | null, erreur?: string): void {
    if (!this.#vivante) return
    this.#vivante = false
    this.#confirmer?.(true)
    this.#suivi.surFin(code, erreur)
  }
}

export class Terminaux {
  readonly #demarrer: () => Processus
  readonly #poignees = new Map<string, Poignee>()
  #processus: Processus | undefined
  #ferme = false

  constructor(demarrer: () => Processus) {
    this.#demarrer = demarrer
  }

  get ouvertes(): number {
    return this.#poignees.size
  }

  ouvrir(id: string, demande: Demande, suivi: Suivi): Poignee {
    if (this.#ferme) throw new Error('L’app se ferme')
    if (this.#poignees.has(id)) throw new Error(`Fenêtre déjà ouverte : ${id}`)
    const processus = (this.#processus ??= this.#lancer())
    const p = new Poignee(id, suivi, (o) => processus.envoyer(o))
    this.#poignees.set(id, p)
    processus.envoyer({ type: 'ouvrir', id, demande })
    return p
  }

  /** Pour les essais : arrête le processus d'un coup. */
  async tuerPourEssai(): Promise<void> {
    const vise = this.#processus
    vise?.arreter()
    while (vise !== undefined && this.#processus === vise) await new Promise((r) => setTimeout(r, 20))
  }

  /** Ferme toutes les fenêtres, puis le processus. Vrai si tout est confirmé. */
  async fermer(): Promise<boolean> {
    this.#ferme = true
    const fins = await Promise.all([...this.#poignees.values()].map((p) => p.fermer()))
    this.#processus?.arreter()
    return fins.every(Boolean)
  }

  #lancer(): Processus {
    const processus = this.#demarrer()
    processus.surNouvelle((n) => {
      if (processus !== this.#processus) return // un ancien processus parle encore
      const p = this.#poignees.get(n.id)
      if (n.type === 'finie' || n.type === 'refusee') this.#poignees.delete(n.id)
      p?.recevoir(n)
    })
    processus.surArret(() => {
      if (processus !== this.#processus) return
      this.#processus = undefined
      const perdues = [...this.#poignees.values()]
      this.#poignees.clear()
      for (const p of perdues) p.finir(null, 'Le processus des terminaux s’est arrêté')
    })
    return processus
  }
}
