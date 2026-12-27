/**
 * Réveille un agent au repos : écrit une ligne courte dans son terminal, puis Entrée.
 *
 * Règles, dans cet ordre d'importance :
 *  1. ne jamais écrire si l'agent travaille, si un accord est ouvert ou si l'utilisateur a commencé une phrase ;
 *  2. ne jamais écrire deux fois le même texte : si rien ne part, seule Entrée est répétée ;
 *  3. ne croire au réveil que sur un début de tour annoncé par l'outil ;
 *  4. sinon le dire (`surEchec`), une fois, au lieu d'insister sans fin.
 *
 * Pourquoi Entrée seule : sous Windows, Codex reçoit le collage comme des touches rapides et peut
 * prendre l'Entrée qui suit pour une ligne de plus (openai/codex n° 56982).
 */

export interface Situation {
  /** Le programme tourne encore. */
  vivant: boolean
  /** Le dernier tour est fini, quelle que soit la façon. */
  auRepos: boolean
  /** Une demande d'accord est affichée : Entrée voudrait dire « oui ». */
  accordOuvert: boolean
  /** l'utilisateur a commencé une phrase. */
  brouillon: boolean
  /** Messages que l'agent n'a pas lus. */
  nonLus: number
}

export type Empechement = 'mort' | 'occupe' | 'accord' | 'brouillon' | 'rien'

export function empechement(s: Situation): Empechement | null {
  if (!s.vivant) return 'mort'
  if (s.nonLus <= 0) return 'rien'
  if (!s.auRepos) return 'occupe'
  if (s.accordOuvert) return 'accord'
  if (s.brouillon) return 'brouillon'
  return null
}

export interface Delais {
  /** Temps calme exigé avant d'écrire. */
  calme: number
  /** Entre le texte et la première Entrée. */
  avantEntree: number
  /** Entre deux Entrées. */
  entreEntrees: number
  /** Entrées en plus de la première. */
  entreesEnPlus: number
  /** Attente après la dernière Entrée avant de déclarer le réveil raté. */
  derniereAttente: number
}

// 25 s en tout : le temps mesuré par TDeck pour un début de tour sur un PC Windows chargé.
export const DELAIS: Delais = { calme: 600, avantEntree: 250, entreEntrees: 3000, entreesEnPlus: 3, derniereAttente: 15_750 }

export interface Liens {
  situation: () => Situation
  /** Écrit dans le terminal. Ne doit pas lever d'erreur : une écriture ratée finit en « mort ». */
  ecrire: (texte: string) => void
  surEchec: () => void
}

/** libre : rien en cours. calme : bientôt. ecrit : texte posé, début de tour attendu. rate : à montrer. */
export type Phase = 'libre' | 'calme' | 'ecrit' | 'rate'

export class Reveil {
  readonly #liens: Liens
  readonly #delais: Delais
  #phase: Phase = 'libre'
  /** Notre texte est dans la zone de saisie de l'outil : ne pas l'écrire une seconde fois. */
  #textePose = false
  #entrees = 0
  #minuterie: ReturnType<typeof setTimeout> | undefined
  #ferme = false

  constructor(liens: Liens, delais: Delais = DELAIS) {
    this.#liens = liens
    this.#delais = delais
  }

  get phase(): Phase {
    return this.#phase
  }

  /** À appeler quand quelque chose a changé : message, fin de tour, accord fermé, touche de l'utilisateur. */
  verifier(): void {
    if (this.#ferme || this.#phase === 'ecrit' || this.#phase === 'rate') return
    if (empechement(this.#liens.situation()) !== null) return this.#liberer()
    // Le calme repart de zéro à chaque changement.
    this.#phase = 'calme'
    this.#dans(this.#delais.calme, () => this.#ecrire())
  }

  /** L'outil a annoncé un début de tour : la zone de saisie est partie avec lui. */
  tourCommence(): void {
    this.#textePose = false
    this.#liberer()
  }

  /** l'utilisateur a vidé la zone de saisie (Ctrl+C) : notre texte n'y est plus. */
  zoneVidee(): void {
    this.#textePose = false
    if (this.#phase !== 'ecrit') return
    this.#liberer()
    this.verifier()
  }

  /** Après un échec, sur demande de l'utilisateur (« Vérifier ») ou au premier signe de vie de l'agent. */
  reessayer(): void {
    if (this.#phase === 'rate') this.#liberer()
    this.verifier()
  }

  fermer(): void {
    this.#ferme = true
    this.#liberer()
  }

  #liberer(): void {
    clearTimeout(this.#minuterie)
    this.#phase = 'libre'
  }

  #dans(ms: number, suite: () => void): void {
    clearTimeout(this.#minuterie)
    this.#minuterie = setTimeout(suite, ms)
  }

  #ecrire(): void {
    const s = this.#liens.situation()
    if (empechement(s) !== null) return this.#liberer()
    this.#phase = 'ecrit'
    this.#entrees = 0
    if (!this.#textePose) {
      this.#textePose = true
      this.#liens.ecrire(`\x1b[200~TDeck: ${s.nonLus} message(s), utilise lire_messages\x1b[201~`)
    }
    this.#dans(this.#delais.avantEntree, () => this.#entree())
  }

  #entree(): void {
    const s = this.#liens.situation()
    if (!s.vivant) return this.#liberer()
    // l'utilisateur écrit à la suite de notre texte, ou un menu est ouvert : on attend, sans compter ce temps.
    if (!s.auRepos || s.accordOuvert || s.brouillon) return this.#dans(this.#delais.entreEntrees, () => this.#entree())
    if (this.#entrees > this.#delais.entreesEnPlus) {
      this.#phase = 'rate'
      return this.#liens.surEchec()
    }
    this.#entrees++
    this.#liens.ecrire('\r')
    const derniere = this.#entrees > this.#delais.entreesEnPlus
    this.#dans(derniere ? this.#delais.derniereAttente : this.#delais.entreEntrees, () => this.#entree())
  }
}
