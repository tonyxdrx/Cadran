/**
 * Un terminal et son outil. C'est le seul endroit qui touche à node-pty.
 *
 * Trois protections, chacune pour un défaut constaté de node-pty sous Windows :
 *  - une écriture ratée n'arrête pas l'app (microsoft/node-pty n° 942 et 976) ;
 *  - `kill()` n'est appelé qu'une fois (deux fois fait planter la 1.1.0, vérifié sous Windows) ;
 *  - si la console ne se ferme pas, on arrête le relais lui-même, ce qui ferme tout son groupe.
 */
import type { EventEmitter } from 'node:events'
import path from 'node:path'
import * as pty from 'node-pty'

export interface OptionsFenetre {
  /** Chemin de relais.exe. `null` : lancement direct, pour les essais hors de Windows. */
  relais: string | null
  programme: string
  args: readonly string[]
  dossier: string
  env: Readonly<Record<string, string>>
  colonnes: number
  lignes: number
  surTexte: (texte: string) => void
  /** Appelé une seule fois, quand l'outil est fini. */
  surFin: (code: number) => void
}

/** Windows refuse au-delà de 32 767 caractères, guillemets compris. */
const LIGNE_MAX = 32_000
const GRACE_MS = 3000

export class LigneTropLongue extends Error {
  constructor(taille: number) {
    super(`Ligne de commande trop longue (${taille} caractères) : passer le texte par lire_messages.`)
    this.name = 'LigneTropLongue'
  }
}

/** Taille au pire, une fois chaque guillemet et chaque barre doublés. */
export function tailleLigne(morceaux: readonly string[]): number {
  return morceaux.reduce((total, m) => total + m.length + (m.match(/["\\]/g)?.length ?? 0) + 3, 0)
}

export class Fenetre {
  readonly #pty: pty.IPty
  #finie = false
  #tuee = false
  readonly #fin: Promise<void>

  constructor(o: OptionsFenetre) {
    if (!path.isAbsolute(o.programme)) throw new Error(`Chemin complet attendu : ${o.programme}`)
    const [exe, args] = o.relais === null ? [o.programme, [...o.args]] : [o.relais, ['lancer', o.programme, ...o.args]]
    const taille = tailleLigne([exe, ...args])
    if (taille > LIGNE_MAX) throw new LigneTropLongue(taille)
    this.#pty = pty.spawn(exe, args, {
      name: 'xterm-256color',
      cols: o.colonnes,
      rows: o.lignes,
      cwd: o.dossier,
      env: o.env,
      ...(process.platform === 'win32' ? { useConptyDll: true } : {}),
    })
    // Sans cet écouteur, une écriture ratée arrête le processus, donc tous les terminaux.
    entreeWindows(this.#pty)?.on('error', () => this.#tuer())
    this.#pty.onData((t) => o.surTexte(t))
    this.#fin = new Promise((ok) => {
      this.#pty.onExit(({ exitCode }) => {
        if (this.#finie) return
        this.#finie = true
        ok()
        o.surFin(exitCode)
      })
    })
  }

  get pid(): number {
    return this.#pty.pid
  }

  get vivante(): boolean {
    return !this.#finie && !this.#tuee
  }

  /** Faux si la fenêtre est finie : l'appelant n'a rien à attraper. */
  ecrire(texte: string): boolean {
    if (!this.vivante) return false
    try {
      this.#pty.write(texte)
      return true
    } catch {
      return false
    }
  }

  redimensionner(colonnes: number, lignes: number): void {
    if (!this.vivante || colonnes < 2 || lignes < 1) return
    try {
      this.#pty.resize(Math.floor(colonnes), Math.floor(lignes))
    } catch {
      // Finie entre-temps : surFin va le dire.
    }
  }

  /** Ferme l'outil et tout ce qu'il a lancé. Vrai si la fin est confirmée. */
  async fermer(): Promise<boolean> {
    this.#tuer()
    if (await this.#finieAvant(GRACE_MS)) return true
    // La fin n'est pas annoncée : ce numéro est donc encore celui du relais, pas un numéro réutilisé.
    // 0 voudrait dire « moi-même » : tous les terminaux partiraient avec.
    if (this.#pty.pid === 0) return this.#finieAvant(GRACE_MS)
    try {
      process.kill(this.#pty.pid, 'SIGKILL')
    } catch {
      // Déjà parti.
    }
    return this.#finieAvant(GRACE_MS)
  }

  #tuer(): void {
    if (this.#tuee || this.#finie) return
    this.#tuee = true
    try {
      this.#pty.kill()
    } catch {
      // Déjà parti.
    }
  }

  #finieAvant(ms: number): Promise<boolean> {
    return new Promise((ok) => {
      const m = setTimeout(() => ok(this.#finie), ms)
      void this.#fin.then(() => {
        clearTimeout(m)
        ok(true)
      })
    })
  }
}

/** Entrée du terminal sous Windows. node-pty 1.2.0-beta.19 ne l'expose pas autrement. */
function entreeWindows(p: pty.IPty): EventEmitter | undefined {
  if (process.platform !== 'win32') return undefined
  const entree = (p as unknown as { _agent?: { inSocket?: EventEmitter } })._agent?.inSocket
  if (typeof entree?.on !== 'function') throw new Error('node-pty a changé : revoir la protection des écritures')
  return entree
}
