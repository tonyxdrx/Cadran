/**
 * Les agents en chair et en os : lance les outils, écoute leurs alertes, les réveille, les ferme.
 * La chaîne décide, cette classe exécute. Elle ne garde rien qui ne puisse se reconstruire.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import serialize, { type SerializeAddon } from '@xterm/addon-serialize'
import headless from '@xterm/headless'
import { lireAlerte, repondreAccord, repondreFullAuto, trierAntigravity, type Alerte } from '../adaptateurs/alertes.ts'
import { commande, ETAT_ANTIGRAVITY, type Accord, type ConfigIa, type Outil } from '../adaptateurs/commande.ts'
import { compteurAntigravity, lecteurClaude, lecteurCodex, SuiviJournal, SuiviSousAgents, type Consommation, type Jauge } from '../adaptateurs/suivi.ts'
import { brouillonApres } from '../terminaux/brouillon.ts'
import { environnement } from '../terminaux/environnement.ts'
import { aUneCommande, programmes } from '../terminaux/en-cours.ts'
import { Reveil, type Situation } from '../terminaux/reveil.ts'
import { LONGUE_COMMANDE } from '../partage/contrat.ts'
import type { Chaine, Lancement, Lanceur } from './chaine.ts'
import type { Interlocuteur } from './ecoute.ts'
import { varsTemporaires } from './executer.ts'
import type { Journal } from './journal.ts'
import { outilsPour, verifierArguments } from './outils.ts'
import type { Poignee, Terminaux } from './terminaux.ts'

/** Sous ce seuil, un nouveau lancement attend : un PC saturé ralentit tous les agents. */
export const MEMOIRE_MIN = 1.5 * 2 ** 30
/** Le lancement suivant attend que celui-ci donne signe de vie. */
const DEMARRAGE_MAX_MS = 20_000
/** Lancé depuis tout ce temps sans aucune alerte : il pose sans doute une question dans son terminal. */
const PREMIER_SIGNE_MS = 15_000
/** Codex lancé depuis tout ce temps sans alerte, et jamais approuvé : il attend l'utilisateur. */
const APPROBATION_MS = 6000
const SILENCE_MS = 5 * 60_000
/** Quota épuisé sans heure de reprise connue : on réessaie de temps en temps. */
const QUOTA_REESSAI_MS = 15 * 60_000
/** Réveils de suite sans que l'agent lise ses messages. Au-delà, insister brûlerait du quota pour rien. */
const REVEILS_VAINS_MAX = 2
/** Une commande lancée par l'agent peut être longue. Au-delà, elle est bloquée elle aussi. */
const COMMANDE_MAX_MS = 30 * 60_000
/** Après cette pause, l'IA a oublié la conversation : le moindre message la lui fait relire au prix fort. */
const MEMOIRE_IA_MS = 55 * 60_000
/** Au-delà, des jetons qui arrivent après la fin d'un tour ne sont plus un simple retard du journal. */
const RETARD_JOURNAL_MS = 20_000
/** Tailles de conversation, en jetons, au-delà desquelles repartir à neuf coûte moins cher. */
const NEUF = { chefApresPause: 60_000, agentApresPause: 100_000, chef: 200_000 }
const CONSIGNE_MAX = 20_000
const LIGNES_GARDEES = 5000

export interface OptionsAgents {
  readonly terminaux: Pick<Terminaux, 'ouvrir'>
  readonly journal: Journal
  /** relais.exe, à son emplacement fixe. */
  readonly relais: string
  /** Faux hors de Windows : l'outil est alors lancé directement. */
  readonly parRelais: boolean
  readonly port: () => number
  readonly trouver: (outil: Outil) => string | null
  readonly accord: () => Accord
  readonly reglagesClaude: () => { reglages: string; outilsMcp: string }
  readonly sansGitBash: () => boolean
  readonly cle: (iaId: string) => string | undefined
  /** Dossier de réglages d'un service, prêt pour ce projet. */
  readonly maison: (iaId: string, projet: string) => string
  readonly parent?: NodeJS.ProcessEnv
  /** Pour les essais seulement. */
  readonly essai?: { args?: (outil: Outil) => string[]; env?: (outil: Outil) => Record<string, string> }
  readonly memoireLibre?: () => number
  /** Pour les essais : l'agent attend-il une commande ? */
  readonly commandeEnCours?: (pid: number, lanceA: number) => Promise<boolean>
  readonly surTexte?: (fenetreId: string, texte: string, numero: number) => void
  readonly surQuotas?: (ia: string, jauges: readonly Jauge[]) => void
  /** Texte et fond des terminaux, « #rrggbb ». */
  readonly couleurs?: () => readonly [string, string]
  /** Codex attend-il encore l'approbation de ses alertes ? */
  readonly approbation?: () => boolean
  readonly surAlerte?: (outil: Outil) => void
  readonly surActivite?: () => void
  readonly surChangement?: () => void
  readonly surErreur?: (e: unknown) => void
}

interface Agent {
  readonly id: string
  readonly jeton: string
  lancement: Lancement
  readonly chaine: () => Chaine
  poignee: Poignee | null
  readonly situation: Situation
  readonly reveil: Reveil
  /** Le terminal en mémoire : répond aux questions de l'outil et sert d'image à l'écran Focus. */
  readonly ecran: headless.Terminal
  readonly image: SerializeAddon
  suivi: SuiviJournal | null
  sousAgents: SuiviSousAgents | null
  lanceA: number
  dernierSigne: number
  premiereAlerte: boolean
  /** Fermé par l'app : sa fin n'est pas une panne. */
  fermeture: boolean
  /** Le réglage d'accord a changé : à relancer dès qu'il est au repos. */
  aRelancer: boolean
  echap: ReturnType<typeof setTimeout> | null
  /** Dernier message en attente au réveil, et réveils restés sans lecture. */
  dernierMessage: string | null
  reveilsVains: number
  texteVu: number
  /** Numéro du dernier texte reçu : l'écran sait ainsi lesquels son image contient déjà. */
  textes: number
  /** Jetons du tour en cours. */
  jetons: number
  /** Jetons des nouvelles réponses d'Antigravity, d'après sa barre d'état. */
  compteur: ReturnType<typeof compteurAntigravity>
  relus: number
  sorties: number
  /** Taille de sa conversation à sa dernière réponse. `null` : pas encore vue. */
  contexte: number | null
  reposDepuis: number
  /** Relancé une fois par l'app parce qu'il était figé, sans avoir fini de tour depuis. */
  dejaRelance: boolean
  silenceDepuis: number | null
  enExamen: boolean
  prochainExamen: number
  activite: string
}

export class Agents {
  readonly #o: OptionsAgents
  readonly #agents = new Map<string, Agent>()
  readonly #parJeton = new Map<string, Agent>()
  readonly #file: Agent[] = []
  #enDemarrage: Agent | null = null
  #finDemarrage: ReturnType<typeof setTimeout> | null = null
  #forcer = false
  readonly #ports = new Map<string, number>()
  readonly #minuterie: ReturnType<typeof setInterval>
  #ferme = false

  constructor(o: OptionsAgents) {
    this.#o = o
    this.#minuterie = setInterval(() => this.surveiller(), 5000)
    this.#minuterie.unref()
  }

  /** Le `Lanceur` d'un projet. */
  lanceur(chaine: () => Chaine): Lanceur {
    return {
      lancer: (l) => this.#inscrire(l, chaine),
      fermer: (id) => this.fermer(id),
      reveiller: (id) => this.#verifierReveil(id),
      relancer: (id) => {
        const a = this.#agents.get(id)
        if (a !== undefined) this.#relancerFige(a)
      },
    }
  }

  /** À donner à l'écoute locale : qui parle avec ce jeton ? */
  interlocuteur(jeton: string): Interlocuteur | undefined {
    const a = this.#parJeton.get(jeton)
    if (a === undefined) return undefined
    return {
      outils: () => outilsPour(a.lancement.role),
      appeler: async (nom, arguments_) => {
        this.#signe(a)
        const x = verifierArguments(nom, arguments_)
        return 'faute' in x ? { texte: x.faute, refus: true } : a.chaine().appeler(a.id, nom, x.a)
      },
      alerte: (outil, brut, parti) => outil === ETAT_ANTIGRAVITY ? this.#compter(a, brut) : this.#alerte(a, outil as Outil, brut, parti),
    }
  }

  /** Fenêtres qui attendent leur tour pour être lancées, et pourquoi. */
  get enAttente(): { fenetreId: string; raison: 'tour' | 'memoire' }[] {
    const memoire = !this.#forcer && this.#memoire() < MEMOIRE_MIN
    return this.#file.map((a) => ({ fenetreId: a.id, raison: memoire && this.#enDemarrage === null ? 'memoire' : 'tour' }))
  }

  /** « Lancer quand même », malgré le manque de mémoire. */
  lancerQuandMeme(): void {
    this.#forcer = true
    this.#suivant()
  }

  /** Les touches de l'utilisateur dans un terminal. Tout passe par ici : l'app sait ainsi s'il a commencé une phrase. */
  taper(fenetreId: string, touches: string): boolean {
    const a = this.#agents.get(fenetreId)
    if (a?.poignee == null) return false
    a.situation.brouillon = brouillonApres(a.situation.brouillon, touches, a.lancement.ia.outil !== 'antigravity')
    if (touches === '\x03' && !a.situation.brouillon) a.reveil.zoneVidee()
    // Claude et Codex annoncent Échap. Antigravity non : sans nouvelle peu après, son tour est fini.
    if (touches === '\x1b' && a.lancement.ia.outil === 'antigravity' && !a.situation.auRepos) {
      if (a.echap !== null) clearTimeout(a.echap)
      a.echap = setTimeout(() => this.#finDeTour(a, 'echap', null), 4000)
    }
    const ecrit = a.poignee.ecrire(touches)
    // Il a répondu dans le terminal à la question d'un outil déjà en route.
    if (touches.includes('\r') && a.premiereAlerte) a.chaine().approuve(a.id)
    this.#reveiller(a)
    return ecrit
  }

  redimensionner(fenetreId: string, colonnes: number, lignes: number): void {
    const a = this.#agents.get(fenetreId)
    if (a === undefined || colonnes < 20 || lignes < 5) return
    a.ecran.resize(colonnes, lignes)
    a.poignee?.redimensionner(colonnes, lignes)
  }

  /** Ce que montre le terminal, avec ses couleurs, et le numéro du dernier texte compris dedans. */
  async image(fenetreId: string): Promise<{ contenu: string; numero: number; colonnes: number; lignes: number } | null> {
    const a = this.#agents.get(fenetreId)
    if (a === undefined) return null
    const numero = a.textes
    await new Promise<void>((ok) => a.ecran.write('', ok))
    return { contenu: a.image.serialize(), numero, colonnes: a.ecran.cols, lignes: a.ecran.rows }
  }

  /** Vrai si le brouillon de l'utilisateur retient des messages : la case affiche « Brouillon en cours ». */
  brouillon(fenetreId: string): boolean {
    return this.#agents.get(fenetreId)?.situation.brouillon ?? false
  }

  get activites(): [string, string][] {
    return [...this.#agents.values()].flatMap((a) => (a.activite === '' ? [] : [[a.id, a.activite] as [string, string]]))
  }

  get brouillons(): string[] {
    return [...this.#agents.values()].filter((a) => a.situation.brouillon).map((a) => a.id)
  }

  /** Le réglage « Me demander l'accord » a changé : chacun repart avec, dès qu'il a fini ce qu'il fait. */
  accordChange(): void {
    for (const a of this.#agents.values()) {
      a.aRelancer = true
      this.#relancerAuRepos(a)
    }
  }

  async fermer(fenetreId: string): Promise<boolean> {
    const a = this.#agents.get(fenetreId)
    if (a === undefined) return true
    a.fermeture = true
    const rang = this.#file.indexOf(a)
    if (rang >= 0) this.#file.splice(rang, 1)
    const fini = (await a.poignee?.fermer()) ?? true
    // Ses dernières lignes : sans elles, les jetons de sa dernière réponse se perdraient.
    await Promise.all([a.suivi?.lire(), a.sousAgents?.lire()])
    this.#noterJetons(a)
    this.#oublier(a)
    return fini
  }

  /** Pour les essais : arrête l'outil sans prévenir personne, comme un plantage. */
  tuerPourEssai(fenetreId: string): void {
    void this.#agents.get(fenetreId)?.poignee?.fermer()
  }

  async toutFermer(): Promise<void> {
    this.#ferme = true
    clearInterval(this.#minuterie)
    if (this.#finDemarrage !== null) clearTimeout(this.#finDemarrage)
    await Promise.all([...this.#agents.keys()].map((id) => this.fermer(id)))
  }

  /** Toutes les 5 s : lancements en attente, agents muets, réveils ratés à retenter. */
  surveiller(maintenant = Date.now()): void {
    this.#suivant()
    for (const a of this.#agents.values()) {
      if (a.poignee === null) continue
      if (a.reveil.phase === 'rate' && maintenant - a.dernierSigne > 60_000) {
        a.dernierSigne = maintenant
        a.reveil.reessayer()
      }
      const muetDepuis = a.premiereAlerte ? 0 : maintenant - a.lanceA
      if (muetDepuis > (this.#codexAttend(a) ? APPROBATION_MS : PREMIER_SIGNE_MS)) a.chaine().demanderApprobation(a.id)
      const attendPremier = !a.premiereAlerte && maintenant - a.lanceA > SILENCE_MS
      const silencieux = !a.situation.auRepos && !a.situation.accordOuvert && maintenant - Math.max(a.dernierSigne, a.texteVu) > SILENCE_MS
      if (attendPremier) a.chaine().sansNouvelles(a.id)
      else if (silencieux) void this.#examiner(a, maintenant)
      else a.silenceDepuis = null
    }
  }

  /** Il ne dit plus rien en plein tour. Quota, commande longue ou vrai blocage : seul le dernier demande d'agir. */
  async #examiner(a: Agent, maintenant: number): Promise<void> {
    if (a.enExamen || maintenant < a.prochainExamen || a.chaine().etat.fenetres.get(a.id)?.muette) return
    if (this.#prochaineRemise(a.lancement.ia) !== null) return this.#finDeTour(a, 'quota', null)
    a.enExamen = true
    try {
      a.silenceDepuis ??= maintenant
      const { pid } = a.poignee!
      const travaille = pid !== undefined && maintenant - a.silenceDepuis < COMMANDE_MAX_MS && (await (this.#o.commandeEnCours ?? commandeEnCours)(pid, a.lanceA))
      if (this.#agents.get(a.id) !== a || a.situation.auRepos || a.dernierSigne > maintenant) return
      if (travaille) {
        // Une nouvelle question dans une minute suffit : tests et compilations prennent leur temps.
        a.prochainExamen = maintenant + 60_000
        a.activite = LONGUE_COMMANDE
        return this.#o.surActivite?.()
      }
      this.#fige(a)
    } finally {
      a.enExamen = false
    }
  }

  /** Figé : l'app le relance une fois elle-même. Si ça recommence, le chef est prévenu et le remplace. */
  #fige(a: Agent): void {
    a.silenceDepuis = null
    if (a.dejaRelance || !this.#relancerFige(a)) return a.chaine().agentFige(a.id)
    a.dejaRelance = true
  }

  /** Même conversation, programme neuf. */
  #relancerFige(a: Agent): boolean {
    const session = a.chaine().etat.fenetres.get(a.id)?.session
    if (session == null || a.poignee === null || a.fermeture || a.situation.brouillon) return false
    a.chaine().relance(a.id)
    this.#rouvrir(a, () => ({ reprise: session, consigne: 'TDeck t’a relancé : tu ne répondais plus. Appelle lire_messages, puis continue là où tu en étais.' }))
    return true
  }

  // ---------- Lancement ----------

  #inscrire(l: Lancement, chaine: () => Chaine): void {
    const ancien = this.#agents.get(l.fenetreId)
    if (ancien !== undefined) this.#oublier(ancien)
    const situation: Situation = { vivant: true, auRepos: false, accordOuvert: false, brouillon: false, nonLus: 0 }
    const ecran = new headless.Terminal({ cols: 120, rows: 36, scrollback: LIGNES_GARDEES, allowProposedApi: true })
    const image = new serialize.SerializeAddon()
    ecran.loadAddon(image)
    const a: Agent = {
      id: l.fenetreId, jeton: randomBytes(24).toString('hex'), lancement: l, chaine, poignee: null, situation, ecran, image, suivi: null, sousAgents: null,
      lanceA: 0, dernierSigne: Date.now(), premiereAlerte: false, fermeture: false, aRelancer: false, echap: null, texteVu: 0, textes: 0, jetons: 0, compteur: compteurAntigravity(l.reprise !== undefined), activite: '', dernierMessage: null, reveilsVains: 0,
      relus: 0, sorties: 0, contexte: null, reposDepuis: l.arreteeA ?? Date.now(), dejaRelance: false, silenceDepuis: null, enExamen: false, prochainExamen: 0,
      reveil: new Reveil({
        situation: () => ({ ...situation, nonLus: this.#sansQuota(a) ? 0 : this.#o.journal.messagesNonLus(l.fenetreId).length }),
        ecrire: (t) => void a.poignee?.ecrire(t),
        surEchec: () => (a.premiereAlerte ? this.#fige(a) : chaine().sansNouvelles(l.fenetreId)),
      }),
    }
    // Un outil qui demande les couleurs du terminal choisit ensuite les siennes : clair ou sombre, comme l'app.
    for (const [n, laquelle] of [[10, 0], [11, 1]] as const) {
      ecran.parser.registerOscHandler(n, (d) => {
        const c = d === '?' ? this.#o.couleurs?.()[laquelle] : undefined
        if (c !== undefined) a.poignee?.ecrire(`\x1b]${n};rgb:${[1, 3, 5].map((i) => c.slice(i, i + 2).repeat(2)).join('/')}\x1b\\`)
        return c !== undefined
      })
    }
    ecran.onData((d) => void a.poignee?.ecrire(d)) // réponses du terminal aux questions de l'outil
    this.#agents.set(a.id, a)
    this.#parJeton.set(a.jeton, a)
    this.#file.push(a)
    this.#suivant()
    this.#o.surChangement?.()
  }

  /** Un lancement à la fois, et seulement s'il reste assez de mémoire. */
  #suivant(): void {
    if (this.#ferme || this.#enDemarrage !== null || this.#file.length === 0) return
    if (!this.#forcer && this.#memoire() < MEMOIRE_MIN && [...this.#agents.values()].some((a) => a.poignee !== null)) return
    // Un outil attend une approbation de l'utilisateur : inutile d'en ouvrir un autre qui poserait la même question.
    const muets = new Set([...this.#agents.values()].filter((x) => x.poignee !== null && !x.premiereAlerte && (this.#codexAttend(x) || Date.now() - x.lanceA > PREMIER_SIGNE_MS)).map((x) => x.lancement.ia.outil))
    const rang = this.#file.findIndex((x) => !muets.has(x.lancement.ia.outil))
    if (rang < 0) return
    this.#forcer = false
    const a = this.#file.splice(rang, 1)[0]!
    this.#enDemarrage = a
    this.#finDemarrage = setTimeout(() => this.#demarre(a), DEMARRAGE_MAX_MS)
    this.#demarrer(a).catch((e: unknown) => {
      this.#o.surErreur?.(e)
      this.#finie(a, null, (e as Error).message)
    })
  }

  #codexAttend(a: Agent): boolean {
    return a.lancement.ia.outil === 'codex' && this.#o.approbation?.() === true
  }

  #demarre(a: Agent): void {
    if (this.#enDemarrage !== a) return
    if (this.#finDemarrage !== null) clearTimeout(this.#finDemarrage)
    this.#enDemarrage = null
    this.#suivant()
    this.#o.surChangement?.()
  }

  async #demarrer(a: Agent): Promise<void> {
    if (a.lancement.reprise !== undefined && a.lancement.consigne !== '' && this.#tropCher(a)) a.lancement = this.#aNeuf(a)
    const { lancement: l } = a
    const programme = this.#o.trouver(l.ia.outil)
    if (programme === null) throw new Error(`${NOMS[l.ia.outil]} n'est pas installé, ou introuvable`)
    if (!existsSync(l.dossier)) throw new Error(`Dossier absent : ${l.dossier}`)
    const port = l.role === 'chef' ? undefined : await this.#portDe(l.dossier)
    if (a.fermeture) return this.#demarre(a)

    // Windows limite la ligne de commande : une très longue consigne passe par un message.
    let { consigne } = l
    if (consigne.length > CONSIGNE_MAX) {
      this.#o.journal.ajouter([], [{ id: `consigne:${a.id}:${Date.now()}`, projetId: a.chaine().projetId, de: 'app', vers: a.id, sujet: 'Ta consigne', texte: consigne, a: Date.now() }])
      consigne = 'Ta consigne est longue : appelle lire_messages (outil tdeck) pour la lire, puis suis-la.'
    }
    const cmd = commande({
      ia: l.ia, accord: this.#o.accord(), consigne, sansGitBash: this.#o.sansGitBash(), dossier: l.dossier,
      liaison: { relais: this.#o.relais, port: this.#o.port() },
      ...(l.ia.outil === 'claude' ? this.#o.reglagesClaude() : {}),
      ...(l.reprise === undefined ? {} : { reprise: l.reprise }),
      ...(l.ia.service === undefined ? {} : { cle: this.#o.cle(l.ia.id) ?? '', maison: this.#o.maison(l.ia.id, a.chaine().etat.projet!.dossier) }),
    })
    const parent = Object.fromEntries(Object.entries(this.#o.parent ?? process.env).filter(([k]) => cmd.retirer?.test(k) !== true))
    const env = environnement(parent, {
      ...cmd.env, ...this.#o.essai?.env?.(l.ia.outil), TDECK_FENETRE: a.id, TDECK_JETON: a.jeton, TDECK_PORT: String(this.#o.port()),
      ...(port === undefined ? {} : { TDECK_PORT_PROJET: String(port), PORT: String(port) }),
      // Le chef est dans le vrai dossier de l'utilisateur : rien ne s'écrit à côté.
      ...(l.role === 'chef' ? {} : varsTemporaires(l.dossier)),
      TERM: 'xterm-256color', COLORTERM: 'truecolor',
    })
    a.lanceA = Date.now()
    a.texteVu = a.lanceA
    a.premiereAlerte = false
    a.situation.auRepos = false
    a.poignee = this.#o.terminaux.ouvrir(`${a.id}:${a.lanceA}`, {
      relais: this.#o.parRelais ? this.#o.relais : null, programme, args: [...(this.#o.essai?.args?.(l.ia.outil) ?? []), ...cmd.args], dossier: l.dossier, env, colonnes: a.ecran.cols, lignes: a.ecran.rows,
    }, {
      surTexte: (t) => {
        a.texteVu = Date.now()
        a.ecran.write(t)
        this.#o.surTexte?.(a.id, t, ++a.textes)
      },
      surFin: (code, erreur) => this.#finie(a, code, erreur),
    })
    if (consigne === '') {
      this.#demarre(a)
      this.#pretApresCalme(a)
    }
  }

  #finie(a: Agent, code: number | null, erreur?: string): void {
    if (this.#agents.get(a.id) !== a) return
    this.#demarre(a)
    if (a.fermeture) return
    this.#oublier(a)
    a.chaine().fenetreMorte(a.id, code, erreur)
  }

  #oublier(a: Agent): void {
    a.fermeture = true
    a.situation.vivant = false
    a.reveil.fermer()
    a.sousAgents?.arreter()
    a.suivi?.arreter()
    if (a.echap !== null) clearTimeout(a.echap)
    a.ecran.dispose()
    if (this.#agents.get(a.id) === a) this.#agents.delete(a.id)
    this.#parJeton.delete(a.jeton)
    this.#demarre(a)
    this.#o.surChangement?.()
  }

  // ---------- Alertes ----------

  async #alerte(a: Agent, outil: Outil, brut: unknown, parti: AbortSignal): Promise<string> {
    // La variable de fenêtre passe aussi aux programmes lancés par l'agent : un autre outil n'est pas lui.
    if (outil !== a.lancement.ia.outil) return '{}'
    const alerte = lireAlerte(outil, brut)
    if (alerte === null) return '{}'
    this.#signe(a)
    this.#o.surAlerte?.(outil)
    if (!a.premiereAlerte) {
      a.premiereAlerte = true
      this.#demarre(a)
      a.chaine().approuve(a.id)
      this.#suivant()
    }
    if ('session' in alerte && alerte.session !== null) {
      a.chaine().sessionConnue(a.id, alerte.session, alerte.journal)
      this.#suivre(a, alerte.journal)
    }
    switch (alerte.genre) {
      case 'session':
        return '{}'
      case 'tour_commence':
        Object.assign(a.situation, { auRepos: false, brouillon: false, accordOuvert: false })
        a.reveil.tourCommence()
        a.dernierMessage = this.#dernierNonLu(a)
        a.chaine().tourCommence(a.id)
        return '{}'
      case 'tour_fini':
        // Une tâche de fond tourne encore et relancera le tour toute seule.
        if (!alerte.enFond) {
          // Les dernières lignes du journal disent parfois pourquoi : on les lit avant de conclure.
          await Promise.all([a.suivi?.lire(), a.sousAgents?.lire()])
          this.#finDeTour(a, alerte.fin, alerte.dernierTexte)
        }
        return '{}'
      case 'attend':
        // Un accord déjà montré dans l'app affiche aussi sa question dans le terminal.
        if (!a.situation.accordOuvert) a.chaine().demanderApprobation(a.id, alerte.texte)
        return '{}'
      case 'question':
        return repondreFullAuto(outil, alerte)
      case 'accord':
        return this.#accord(a, outil, alerte, parti)
    }
  }

  async #accord(a: Agent, outil: Outil, alerte: Extract<Alerte, { genre: 'accord' }>, parti: AbortSignal): Promise<string> {
    const reglage = this.#o.accord()
    if (reglage === 'jamais') return repondreAccord(outil, 'oui')
    if (outil === 'antigravity') {
      const d = trierAntigravity(alerte.outil, alerte.detail, reglage === 'important')
      if (d !== null) return repondreAccord(outil, d)
    }
    const { decision, annuler } = a.chaine().accord(a.id, alerte.outil, alerte.detail)
    a.situation.accordOuvert = true
    parti.addEventListener('abort', annuler, { once: true })
    if (parti.aborted) annuler()
    try {
      return repondreAccord(outil, await decision)
    } finally {
      parti.removeEventListener('abort', annuler)
      a.situation.accordOuvert = false
      a.dernierSigne = Date.now()
      this.#reveiller(a)
    }
  }

  #finDeTour(a: Agent, fin: 'normale' | 'erreur' | 'quota' | 'echap', dernierTexte: string | null): void {
    if (this.#agents.get(a.id) !== a || a.fermeture) return
    if (a.echap !== null) clearTimeout(a.echap)
    a.echap = null
    a.situation.auRepos = true
    a.situation.accordOuvert = false
    a.reposDepuis = Date.now()
    a.silenceDepuis = null
    if (fin === 'normale') a.dejaRelance = false
    const jusqua = fin === 'quota' ? (this.#prochaineRemise(a.lancement.ia) ?? Date.now() + QUOTA_REESSAI_MS) : undefined
    this.#noterJetons(a)
    a.activite = ''
    a.chaine().tourFini(a.id, fin, { dernierTexte, ...(jusqua === undefined ? {} : { jusqua }) })
    if (this.#relancerAuRepos(a)) return
    // Il a fini son tour sans lire ce pour quoi on l'a réveillé.
    if (a.dernierMessage !== null && this.#dernierNonLu(a) === a.dernierMessage) {
      if (++a.reveilsVains > REVEILS_VAINS_MAX) return a.chaine().agentFige(a.id)
    } else a.reveilsVains = 0
    // Après Échap, l'agent attend l'utilisateur : un message ne le relance pas dans son dos.
    if (fin !== 'echap') this.#reveiller(a)
  }

  #noterJetons(a: Agent): void {
    // Que des relus : ils attendent la prochaine réponse, un fait porte toujours des jetons neufs.
    if (a.jetons === 0) return
    // Le journal de l'outil peut arriver un peu après la fin du tour. Bien plus tard, l'agent consomme alors qu'il devrait dormir.
    a.chaine().noterJetons(a.id, { nombre: a.jetons, relus: a.relus, sorties: a.sorties, repos: a.situation.auRepos && Date.now() - a.reposDepuis > RETARD_JOURNAL_MS })
    a.jetons = a.relus = a.sorties = 0
  }

  /** Rend une ligne vide : rien ne s'ajoute à l'écran d'Antigravity. Arrivée après la fin du tour, elle est notée tout de suite. */
  #compter(a: Agent, brut: unknown): Promise<string> {
    if (a.lancement.ia.outil === 'antigravity') this.#ajouterJetons(a, a.compteur(brut))
    return Promise.resolve('')
  }

  #ajouterJetons(a: Agent, { nombre, relus, sorties, contexte }: Consommation, sousAgent = false): void {
    if (nombre + relus === 0) return
    a.jetons += nombre
    a.relus += relus
    a.sorties += sorties
    // Un sous-agent a sa propre conversation : la sienne ne grossit pas.
    if (!sousAgent) a.contexte = contexte
    if (a.situation.auRepos) this.#noterJetons(a)
  }

  #signe(a: Agent): void {
    a.dernierSigne = Date.now()
    if (a.echap !== null) clearTimeout(a.echap)
    a.echap = null
  }

  /** Codex ne prévient pas quand un tour finit en erreur : son journal, si. Celui de Claude ne sert qu'aux jetons. */
  #suivre(a: Agent, fichier: string | null): void {
    const { outil } = a.lancement.ia
    if (fichier === null || a.suivi !== null || outil === 'antigravity') return
    const lire = (outil === 'codex' ? lecteurCodex : lecteurClaude)()
    if (outil === 'claude') a.sousAgents = new SuiviSousAgents(fichier, (f) => f.genre === 'jetons' && this.#ajouterJetons(a, f, true), a.lancement.reprise === undefined)
    a.suivi = new SuiviJournal(fichier, (l) => {
      for (const f of lire(l)) {
        if (f.genre === 'quotas') {
          this.#jauges.set(a.lancement.ia.id, f.jauges)
          this.#o.surQuotas?.(a.lancement.ia.id, f.jauges)
        } else if (f.genre === 'jetons') this.#ajouterJetons(a, f)
        else if (f.genre === 'activite') {
          a.activite = f.texte
          this.#o.surActivite?.()
        }
        else if (!a.situation.auRepos) this.#finDeTour(a, f.fin, f.texte)
      }
    }, a.lancement.reprise === undefined)
  }

  readonly #jauges = new Map<string, readonly Jauge[]>()

  /** Quotas lus ailleurs que dans le journal d'un agent, par exemple la barre d'état de Claude. */
  noterQuotas(ia: string, jauges: readonly Jauge[]): void {
    this.#jauges.set(ia, jauges)
  }

  #prochaineRemise(ia: ConfigIa): number | null {
    const pleines = (this.#jauges.get(ia.id) ?? []).filter((j) => j.utilise >= 99 && j.jusqua !== null && j.jusqua > Date.now())
    return pleines.length === 0 ? null : Math.max(...pleines.map((j) => j.jusqua!))
  }

  // ---------- Réveils et relances ----------

  #verifierReveil(id: string): void {
    const a = this.#agents.get(id)
    if (a === undefined) return
    // Interrompu par l'utilisateur : seul un message de l'utilisateur, ou « Reprendre », le remet en route.
    const f = a.chaine().etat.fenetres.get(id)
    // Il ne lisait plus : seul un nouveau message vaut un nouvel essai.
    if (a.reveilsVains > REVEILS_VAINS_MAX) {
      if (this.#dernierNonLu(a) === a.dernierMessage) return
      a.reveilsVains = 0
    }
    if (f?.derniereFin === 'echap' && !this.#o.journal.messagesNonLus(id).some((m) => m.de === 'toi')) return
    this.#reveiller(a)
  }

  /** Un message attend peut-être : le réveiller, ou repartir d'une conversation neuve si l'ancienne coûte trop cher à relire. */
  #reveiller(a: Agent): void {
    const { auRepos, accordOuvert, brouillon } = a.situation
    const enAttente = auRepos && !accordOuvert && !brouillon && a.poignee !== null && !a.fermeture && a.reveil.phase !== 'ecrit' && !this.#sansQuota(a) && this.#dernierNonLu(a) !== null
    if (!enAttente) return a.reveil.verifier()
    if (this.#tropCher(a)) return this.#rouvrir(a, () => this.#aNeuf(a))
    // Après un quota épuisé, un menu peut être ouvert dans le terminal : nos touches y choisiraient au hasard.
    const suite = a.chaine().etat.fenetres.get(a.id)?.derniereFin === 'quota' ? this.#reprendre(a) : null
    if (suite !== null) return this.#rouvrir(a, () => this.#reprendre(a) ?? suite)
    a.reveil.verifier()
  }

  #tropCher(a: Agent): boolean {
    const chef = a.lancement.role === 'chef'
    const pause = Date.now() - a.reposDepuis > MEMOIRE_IA_MS || (chef && a.chaine().entreDeuxPhases)
    // Taille inconnue après un redémarrage de TDeck : le chef a de quoi repartir, un agent garde sa conversation.
    const taille = a.contexte ?? (chef ? NEUF.chefApresPause : 0)
    return pause ? taille >= (chef ? NEUF.chefApresPause : NEUF.agentApresPause) : chef && taille >= NEUF.chef
  }

  /** Le lancement d'une conversation neuve, ou celui d'avant si sa consigne n'existe plus. */
  #aNeuf(a: Agent): Lancement {
    const consigne = a.chaine().consigneNeuve(a.id)
    if (consigne === null) return a.lancement.reprise === undefined ? { ...a.lancement, ...this.#reprendre(a) } : a.lancement
    const { reprise: _, ...reste } = a.lancement
    a.suivi?.arreter()
    a.sousAgents?.arreter()
    a.suivi = a.sousAgents = null
    a.contexte = null
    a.reposDepuis = Date.now()
    a.compteur = compteurAntigravity(false)
    return { ...reste, consigne }
  }

  #reprendre(a: Agent): { reprise: string; consigne: string } | null {
    const session = a.chaine().etat.fenetres.get(a.id)?.session
    if (session == null) return null
    const enAttente = this.#o.journal.messagesNonLus(a.id).length
    // Un message attend : il est donné au lancement, l'outil n'est pas encore prêt à recevoir des touches.
    return { reprise: session, consigne: enAttente > 0 ? `TDeck: ${enAttente} message(s), utilise lire_messages` : '' }
  }

  #sansQuota(a: Agent): boolean {
    const f = a.chaine().etat.fenetres.get(a.id)
    return f?.derniereFin === 'quota' && (f.jusqua ?? 0) > Date.now()
  }

  /** Même conversation, nouveau réglage. Vrai si l'agent est en train de repartir. */
  #relancerAuRepos(a: Agent): boolean {
    if (!a.aRelancer || !a.situation.auRepos || a.poignee === null || a.situation.brouillon) return false
    if (a.chaine().etat.fenetres.get(a.id)?.session == null) return false
    a.aRelancer = false
    this.#rouvrir(a, () => ({ ...this.#reprendre(a) }))
    return true
  }

  /** Ferme l'outil, puis le rouvre dans la même fenêtre. */
  #rouvrir(a: Agent, suite: () => Partial<Lancement>): void {
    const ancienne = a.poignee!
    a.fermeture = true
    a.reveil.tourCommence() // ce qu'il avait écrit part avec l'ancien programme
    void ancienne.fermer().then(async () => {
      // Ses dernières lignes, avant de changer de conversation.
      await Promise.all([a.suivi?.lire(), a.sousAgents?.lire()])
      this.#noterJetons(a)
      if (this.#agents.get(a.id) !== a || this.#ferme) return
      a.fermeture = false
      a.poignee = null
      a.ecran.reset()
      this.#o.surTexte?.(a.id, '\x1bc', ++a.textes) // l'écran de l'utilisateur repart de zéro aussi
      Object.assign(a.situation, { auRepos: false, accordOuvert: false })
      a.lancement = { ...a.lancement, ...suite() }
      this.#file.push(a)
      this.#suivant()
    }).catch((e: unknown) => this.#o.surErreur?.(e))
  }

  /** Relancé sans consigne : au repos dès que son écran ne bouge plus. */
  #pretApresCalme(a: Agent): void {
    const m = setInterval(() => {
      if (this.#agents.get(a.id) !== a) return clearInterval(m)
      if (a.poignee === null || Date.now() - a.lanceA < 3000 || Date.now() - a.texteVu < 1500) return
      clearInterval(m)
      a.premiereAlerte = true
      a.situation.auRepos = true
      this.#reveiller(a)
    }, 300)
    m.unref()
  }

  #dernierNonLu(a: Agent): string | null {
    return this.#o.journal.messagesNonLus(a.id).at(-1)?.id ?? null
  }

  #memoire(): number {
    return (this.#o.memoireLibre ?? os.freemem)()
  }

  /** Un port par dossier : deux agents peuvent lancer le même site sans se gêner. */
  async #portDe(dossier: string): Promise<number> {
    const connu = this.#ports.get(dossier)
    if (connu !== undefined) return connu
    const pris = new Set(this.#ports.values())
    for (;;) {
      const port = await new Promise<number>((ok, non) => {
        const s = net.createServer()
        s.once('error', non)
        s.listen(0, '127.0.0.1', () => {
          const { port: p } = s.address() as net.AddressInfo
          s.close(() => ok(p))
        })
      })
      if (pris.has(port)) continue
      this.#ports.set(dossier, port)
      return port
    }
  }
}

const NOMS: Record<Outil, string> = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity' }

const commandeEnCours = async (pid: number, lanceA: number): Promise<boolean> => {
  if (pid === 0) return true // pas encore connu : on ne relance pas à l'aveugle
  const p = await programmes()
  // Impossible à savoir : dans le doute, on ne coupe pas un travail en cours.
  return p === null || aUneCommande(p, pid, lanceA)
}
