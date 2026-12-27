/**
 * La chaîne d'un projet : qui fait quoi, qui prévient qui, et ce qui se passe quand ça se passe mal (§7).
 *
 * Tout ce qui est décidé ici s'appuie sur l'état calculé depuis le journal, et chaque effet y est noté.
 * Cette classe ne lance aucun programme elle-même : elle le demande au `Lanceur`.
 *
 * En full auto (« Jamais »), rien n'attend l’utilisateur, sauf ce que personne d'autre ne peut faire à sa place :
 * libérer ses propres fichiers, ou remettre en marche un chef qui ne démarre plus.
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Changements } from '../partage/contrat.ts'
import type { Accord, ConfigIa } from '../adaptateurs/commande.ts'
import { appliquer, etatEtape, fenetresOuvertes, type Demande, type Etape, type EtatProjet, type FenetreConnue } from '../partage/etat.ts'
import type { Donnees, Evenement, NouvelEvenement, Role, TypeEvenement } from '../partage/evenements.ts'
import { enResume, enTexte } from '../partage/textes.ts'
import { horsZone, zonesCommunes } from '../partage/zones.ts'
import { blocage, nomEtape } from './blocage.ts'
import { consigneChef, consigneControle, consigneRealisation, DEBUT_CONSIGNE } from './consignes.ts'
import { ErreurGit, type Depot, type ResultatCommande, type ResultatFusion } from './git.ts'
import type { Journal, Message } from './journal.ts'
import { nouveauNom } from './noms.ts'
import { autresRegles } from './regles.ts'
import { listerSkills, resoudreSkills } from './skills.ts'

export interface Lancement {
  readonly fenetreId: string
  readonly nom: string
  readonly ia: ConfigIa
  readonly role: Role
  readonly dossier: string
  readonly consigne: string
  /** Numéro de la conversation à reprendre. */
  readonly reprise?: string
  /** Dernier signe de vie avant cette reprise. */
  readonly arreteeA?: number
}

export interface Lanceur {
  lancer(l: Lancement): void
  /** Ferme l'outil et tout ce qu'il a lancé. Vrai si la fin est confirmée. */
  fermer(fenetreId: string): Promise<boolean>
  /** Un message attend cette fenêtre. */
  reveiller(fenetreId: string): void
  /** Ferme l'outil et rouvre la même conversation : le seul remède à un agent figé. */
  relancer(fenetreId: string): void
}

/** Ce que la chaîne demande à Git. Les tests en donnent un faux, bien plus rapide. */
export type DepotChaine = Pick<Depot, 'principale' | 'tete' | 'tetePrincipale' | 'dansLaPrincipale' | 'examiner' | 'enregistrer' | 'fichiers' | 'fusionner' | 'apporterPrincipale' | 'ouvrirRealisation' | 'ouvrirControle' | 'replacer' | 'retirer' | 'annuler' | 'changements'>

export interface Outils {
  readonly journal: Journal
  readonly depot: DepotChaine
  readonly projetId: string
  readonly lanceur: Lanceur
  readonly ias: () => readonly ConfigIa[]
  readonly accord: () => Accord
  /** Une indication de l’utilisateur pour le chef, par exemple l'IA à préférer. */
  readonly conseil?: () => string | null
  /** Plus de quota pour cette IA en ce moment, d'après ses jauges. */
  readonly sansQuota?: (ia: string) => boolean
  /** Il ne reste à cette IA que la part gardée pour le chef. */
  readonly enReserve?: (ia: string) => boolean
  readonly executer: (commande: string, dossier: string, delaiMs: number) => Promise<ResultatCommande>
  readonly skillsLivres?: string
  readonly maintenant?: () => number
  readonly surErreur?: (e: unknown) => void
}

/** Réponse à un agent. `apresEnvoi` : à faire seulement quand il l'a reçue. */
export interface Reponse {
  readonly texte: string
  readonly refus?: true
  readonly apresEnvoi?: () => void
}
const ok = (texte: string, apresEnvoi?: () => void): Reponse => (apresEnvoi === undefined ? { texte } : { texte, apresEnvoi })
const non = (texte: string): Reponse => ({ texte: `Refusé : ${texte}`, refus: true })

const APPROBATIONS: Record<FenetreConnue['outil'], string> = {
  claude: 'Claude demande une fois si tu fais confiance à ce projet. Dans son terminal, choisis « Yes, I trust this folder ».',
  codex: 'Codex demande une fois d’approuver les alertes de TDeck. Dans son terminal, choisis « Trust all and continue ».',
  antigravity: 'Antigravity pose une question avant de commencer. Réponds-lui dans son terminal.',
}
export const RETOURS_MAX = 3
/** En full auto, une autre IA prend l'étape après ce nombre de refus. Se règle avec « refus_max ». */
const REFUS_MAX = 2
/** Sans quota pour plus longtemps que ça, on laisse sa place : sinon l'étape, ou tout le projet, s'arrête. */
const ATTENTE_QUOTA_MS = 10 * 60_000
export const BLOCAGE_MS = 60_000
const TESTS_MAX_MS = 10 * 60_000
const ESSAIS_FUSION = 5
const MESSAGES_SANS_TRAVAIL = 6
const REPRISES_CHEF_MAX = 3
const FENETRE_REPRISES_MS = 10 * 60_000

type Faits = Partial<Pick<NouvelEvenement, 'phaseId' | 'etapeId' | 'fenetreId' | 'ia' | 'role' | 'resume' | 'source' | 'id'>>
interface Envoi { de: FenetreConnue | 'app' | 'toi'; vers: string; sujet: string; texte: string; phaseId?: string | undefined }

export class Chaine {
  readonly projetId: string
  readonly #o: Outils
  #etat: EtatProjet
  readonly #desabonner: () => void
  readonly #verrous = new Map<string, Promise<unknown>>()
  /** Accords en attente de l’utilisateur : l'alerte de l'outil est encore ouverte. */
  readonly #accords = new Map<string, (choix: 'oui' | 'non' | 'laisser') => void>()
  /** Rappels faits à un agent qui finit sans rendre. */
  readonly #oublis = new Map<string, number>()
  /** Agents qui ont écrit à quelqu'un pendant leur tour : ils attendent une réponse, ils n'ont pas oublié. */
  readonly #ontEcrit = new Set<string>()
  readonly #bavardages = new Map<string, number>()
  readonly #enFermeture = new Set<string>()
  readonly #comprises = new Set<string>()
  /** Fusions demandées qui attendent leur tour. */
  readonly #aFusionner = new Set<string>()
  /** Noms donnés à des agents dont le dossier est en cours de création. */
  readonly #nomsReserves = new Set<string>()
  #reprisesChef: number[] = []
  #bloqueDepuis: number | null = null
  #relances = 0
  #enCours = 0
  #arretee = false

  constructor(outils: Outils) {
    this.#o = outils
    this.projetId = outils.projetId
    this.#etat = outils.journal.etat(outils.projetId)
    this.#desabonner = outils.journal.abonner((faits) => {
      for (const f of faits) if (f.projetId === this.projetId) this.#recevoir(f)
    })
  }

  get etat(): EtatProjet {
    return this.#etat
  }

  /** Vrai pendant une opération longue de l'app : enregistrement, fusion, tests. */
  get occupee(): boolean {
    return this.#enCours > 0
  }

  /** Projet retiré : les agents partent, leur travail et leurs dossiers restent. */
  async suspendre(calme: number): Promise<void> {
    this.#arretee = true
    const partir = (): Promise<unknown> => Promise.all(fenetresOuvertes(this.#etat).map((f) => this.#fermerFenetre(f, 'app', `${f.nom} arrêté : projet retiré`)))
    await partir()
    for (const limite = Date.now() + calme; this.occupee && Date.now() < limite;) await new Promise((suite) => setTimeout(suite, 50))
    // Un agent était peut-être en train de naître.
    await partir()
    this.arreter()
  }

  arreter(): void {
    this.#arretee = true
    this.#desabonner()
    for (const repondre of [...this.#accords.values()]) repondre('laisser')
    this.#accords.clear()
  }

  // ---------- l’utilisateur ----------

  /** Première consigne, ou consigne à un chef déjà là. */
  donnerConsigne(texte: string, ia?: string): void {
    this.#noter('consigne.donnee', 'toi', { texte }, { resume: texte })
    const chef = this.#chef()
    if (chef !== undefined) return this.#prevenir([{ de: 'toi', vers: chef.id, sujet: 'Nouvelle consigne de l’utilisateur', texte }])
    this.#ouvrirChef(ia ?? this.#etat.projet!.chef, texte)
  }

  /** « + Tâche », « + Contrôle » : l'étape attend « Lancer », demandé dès que les précédentes sont finies. */
  ajouterEtape(o: { titre: string; phaseId?: string | undefined; apres?: string[] | undefined; genre?: Etape['genre'] | undefined; ia?: string | undefined }): string {
    const phaseId = o.phaseId ?? this.#phaseCourante() ?? this.#creerPhase('Suite', 'toi')
    const etapeId = randomUUID()
    this.#noter('etape.creee', 'toi', { code: this.#nouveauCode(phaseId), titre: o.titre, genre: o.genre ?? 'tache', apres: o.apres ?? [], zone: [], ...(o.ia === undefined ? {} : { ia: o.ia }) }, { phaseId, etapeId, resume: o.titre })
    this.#demanderFeuxVerts()
    return etapeId
  }

  confierEtape(etapeId: string, ia: string): void {
    this.#noter('etape.confiee', 'toi', { ia }, { etapeId })
  }

  #demanderFeuxVerts(): void {
    for (const e of this.#etat.etapes.values()) {
      if (e.feuVert || e.retiree || e.terminee || !e.apres.every((x) => this.#etat.etapes.get(x)?.terminee)) continue
      this.#demander('feu_vert', `Lancer « ${e.titre} » ?`, ['Lancer'], { etapeId: e.id })
    }
  }

  /** « Écrire à @lynx » : le message part tout de suite s'il est au repos, sinon à la fin de son tour. */
  ecrireA(fenetreId: string, texte: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte) return
    if (f.role === 'chef') return this.donnerConsigne(texte)
    this.#prevenir([{ de: 'toi', vers: f.id, sujet: 'Message de l’utilisateur', texte }])
  }

  /** L’utilisateur préfère répondre dans le terminal : l'outil y pose alors sa propre question. */
  laisserAuTerminal(demandeId: string): void {
    const d = this.#etat.demandes.get(demandeId)
    const repondre = this.#accords.get(demandeId)
    if (d === undefined || repondre === undefined) return
    this.#accords.delete(demandeId)
    this.#noter('demande.repondue', 'toi', { demandeId, choix: 'Dans le terminal' }, { etapeId: d.etapeId ?? undefined, fenetreId: d.fenetreId ?? undefined })
    repondre('laisser')
  }

  /** L'outil pose dans son terminal une question que l’utilisateur ne verrait pas : la première fois, ou plus tard avec son `texte`. */
  demanderApprobation(fenetreId: string, texte?: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f?.ouverte) this.#demander('approbation', texte === undefined ? APPROBATIONS[f.outil] : `${f.nom} pose une question dans son terminal. ${texte}`.trim(), ['Voir le terminal'], { etapeId: f.etapeId ?? undefined, fenetreId })
  }

  approuve(fenetreId: string): void {
    for (const d of this.#etat.demandes.values()) if (d.genre === 'approbation' && d.fenetreId === fenetreId) this.#noter('demande.repondue', 'app', { demandeId: d.id, choix: 'Approuvé' }, { fenetreId, etapeId: d.etapeId ?? undefined })
  }

  noterJetons(fenetreId: string, { nombre, relus, sorties, repos }: { nombre: number; relus: number; sorties: number; repos: boolean }): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f !== undefined && nombre > 0) this.#noter('jetons.releves', 'app', { nombre, ...(relus > 0 ? { relus } : {}), ...(sorties > 0 ? { sorties } : {}), ...(repos ? { repos: true as const } : {}) }, this.#de(f))
  }

  renommerEtape(etapeId: string, titre: string): void {
    this.#noter('etape.renommee', 'toi', { titre }, { etapeId })
  }

  async retirerEtape(etapeId: string, acteur: 'toi' | FenetreConnue = 'toi'): Promise<void> {
    const etape = this.#etat.etapes.get(etapeId)
    if (etape === undefined || etape.terminee || etape.retiree) return
    this.#ecrire([acteur === 'toi' ? this.#fait('etape.retiree', 'toi', {}, { etapeId, phaseId: etape.phaseId }) : this.#fait('etape.retiree', acteur.nom, {}, { ...this.#de(acteur), etapeId, phaseId: etape.phaseId, source: 'declare' })])
    await Promise.all(this.#fenetresDe(etapeId).map((f) => this.#fermerFenetre(f, acteur === 'toi' ? 'toi' : 'app')))
    // Son travail reste dans sa branche Git ; les dossiers, eux, rempliraient le disque.
    this.#suivre(this.#seul(`etape:${etapeId}`, () => this.#retirerDossiers(etapeId, true)))
    if (acteur === 'toi') this.#prevenirChef('app', `${nomEtape(etape)} retirée par l’utilisateur`, `L’utilisateur a retiré ${nomEtape(etape)}.${this.#dependantes(etapeId)}`)
  }

  /** Défait la fusion d'une étape finie, qui redevient à faire. Rend la raison si c'est impossible. */
  annulerFusion(etapeId: string): Promise<string | null> {
    return this.#seul('fusion', () => this.#pendant(async () => {
      for (let essai = 1; essai <= ESSAIS_FUSION; essai++) {
        const etape = this.#etat.etapes.get(etapeId)
        if (etape?.fusion == null) return 'Cette étape n’a rien apporté au projet : il n’y a rien à annuler.'
        const { commit } = etape.fusion
        const r = await this.#o.depot.annuler(commit, `Annule ${nomEtape(etape)}`)
        if (this.#arretee) return null
        if (r.etat === 'main_a_bouge') continue
        if (r.etat === 'fichiers_de_tony') return `Tu as des changements en cours dans ${r.fichiers.slice(0, 5).join(', ')}. Enregistre-les, puis recommence.`
        if (r.etat === 'conflit') {
          this.#prevenirChef('toi', `Annuler ${nomEtape(etape)}`, `L’utilisateur veut annuler ce travail, mais d'autres étapes ont changé les mêmes lignes depuis : ${r.fichiers.slice(0, 20).join(', ')}. Crée une étape qui le fait : « git revert --no-commit -m 1 ${commit} », régler les conflits en gardant le travail des autres, tester, rendre.`, etape.phaseId)
          return 'D’autres étapes ont changé les mêmes lignes. Rien n’a bougé : le chef s’en occupe.'
        }
        this.#ecrire([this.#fait('fusion.annulee', 'toi', { commit: r.commit }, { etapeId, phaseId: etape.phaseId, resume: `${nomEtape(etape)} annulée dans ${this.#o.depot.principale}` })])
        // Un dossier gardé doit connaître l'annulation, sinon son travail serait cru déjà fusionné.
        for (const d of new Set([...this.#etat.fenetres.values()].filter((f) => f.etapeId === etapeId && f.role === 'realisation' && existsSync(f.dossier)).map((f) => f.dossier))) await this.#o.depot.apporterPrincipale(d).catch((e: unknown) => this.#o.surErreur?.(e))
        const suite = [...this.#etat.etapes.values()].filter((e) => e.apres.includes(etapeId) && !e.retiree && (e.rendu !== null || this.#fenetresDe(e.id).length > 0))
        this.#prevenirChef('toi', `${nomEtape(etape)} annulée`, `L’utilisateur a annulé ce travail : il n'est plus dans ${this.#o.depot.principale}, et l'étape est de nouveau à faire. Cherche ce qui n'allait pas, puis rouvre-la avec une consigne corrigée. L'auteur retrouve l'ancien travail avec « git revert --no-commit ${r.commit} ».${suite.length > 0 ? `\nS'appuient dessus, à vérifier : ${suite.map(nomEtape).join(', ')}.` : ''}`, etape.phaseId)
        return null
      }
      return `${this.#o.depot.principale} change sans arrêt. Réessaie dans un moment.`
    }))
  }

  changements(etapeId: string): Promise<Changements> {
    const etape = this.#etat.etapes.get(etapeId)
    if (etape?.fusion) return this.#o.depot.changements({ fusion: etape.fusion.commit })
    const f = [...this.#etat.fenetres.values()].filter((x) => x.etapeId === etapeId && x.role === 'realisation' && existsSync(x.dossier)).at(-1)
    if (f !== undefined) return this.#o.depot.changements({ dossier: f.dossier })
    if (etape?.rendu?.commit != null) return this.#o.depot.changements({ rendu: etape.rendu.commit })
    return Promise.resolve({ fichiers: [], texte: '', coupe: false })
  }

  /** l’utilisateur ferme une fenêtre lui-même. */
  async fermerFenetre(fenetreId: string): Promise<void> {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f?.ouverte) await this.#fermerFenetre(f, 'toi')
  }

  /** « Reprendre » : même conversation, dans la même case. */
  reprendreFenetre(fenetreId: string, par: 'toi' | 'app' = 'toi'): boolean {
    const f = this.#etat.fenetres.get(fenetreId)
    const ia = f && this.#ia(f.ia)
    if (f?.ouverte && f.tour === null) {
      // Arrêté par une erreur ou par Échap, mais toujours là : un message de l’utilisateur suffit à le relancer.
      this.#prevenir([{ de: 'toi', vers: f.id, sujet: 'Reprends', texte: 'L’utilisateur te demande de reprendre là où tu en étais.' }])
      return true
    }
    if (f === undefined || f.ouverte || ia === undefined || !existsSync(f.dossier)) return false
    const etape = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
    if (etape !== undefined && this.#memeIa(f, this.#iaAuteur(etape.id))) {
      this.#suivre(this.#reconfier(f, f.ia, par))
      return true
    }
    // Il attendait une réponse ou un verdict : il revient au repos, sans dépenser de quota.
    const attend = f.derniereFin === 'normale' && this.#o.journal.messagesNonLus(f.id).length === 0 && f.session !== null && (f.role === 'chef' || (etape !== undefined && !doitAgir(f, etape)))
    this.#noter('reprise', par, {}, this.#de(f))
    this.#lancer(f, ia, attend ? '' : f.role === 'chef' ? 'TDeck a redémarré. Appelle lire_projet, puis lire_messages, et continue.' : 'TDeck a redémarré. Appelle lire_messages, puis continue ton étape là où elle en était.')
    return true
  }

  /** Rouvre tout ce qui travaillait quand TDeck s'est arrêté : le chef, puis un agent par rôle et par étape en cours. */
  reprendreTout(par: 'toi' | 'app' = 'toi'): void {
    const parPlace = new Map<string, FenetreConnue>()
    for (const f of [...this.#etat.fenetres.values()].sort((a, b) => a.seq - b.seq)) {
      const etape = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
      if (f.role === 'chef' || (etape !== undefined && !etape.terminee && !etape.retiree)) parPlace.set(`${f.etapeId} ${f.role}`, f)
    }
    for (const f of parPlace.values()) if (f.fermee === 'app') this.reprendreFenetre(f.id, par)
  }

  /** Au démarrage : le travail coupé repart seul en full auto, sinon l’utilisateur décide. */
  apresRedemarrage(): void {
    const enCours = [...this.#etat.etapes.values()].some((e) => !e.terminee && !e.retiree) || this.#dernierChef()?.derniereFin === 'arret'
    if (!enCours || ![...this.#etat.fenetres.values()].some((f) => f.fermee === 'app')) return
    if (this.#o.accord() === 'jamais') return this.reprendreTout('app')
    this.#demander('projet_arrete', 'Le projet s’est arrêté en plein travail.', ['Reprendre'], {})
  }

  /** l’utilisateur répond à une demande. Faux si elle n'est plus ouverte ou si le choix n'en fait pas partie. */
  repondre(demandeId: string, choix: string): boolean {
    const d = this.#etat.demandes.get(demandeId)
    if (d === undefined || !d.choix.includes(choix)) return false
    // « Voir » n'est pas une réponse : l'écran montre, la demande reste ouverte.
    if (choix.startsWith('Voir')) return true
    const etape = d.etapeId === null ? undefined : this.#etat.etapes.get(d.etapeId)
    this.#noter('demande.repondue', 'toi', { demandeId, choix }, { etapeId: d.etapeId ?? undefined, fenetreId: d.fenetreId ?? undefined, resume: choix })
    this.#suivreReponse(d, choix, etape)
    return true
  }

  #suivreReponse(d: Demande, choix: string, etape: Etape | undefined): void {
    switch (d.genre) {
      case 'accord': {
        if (choix === 'Toujours autoriser') this.#retenirRegle(d.id)
        this.#accords.get(d.id)?.(choix === 'Refuser' ? 'non' : 'oui')
        this.#accords.delete(d.id)
        return
      }
      case 'question': {
        const vers = d.fenetreId === null ? undefined : this.#etat.fenetres.get(d.fenetreId)
        this.#prevenir([{ de: 'toi', vers: vers?.ouverte ? vers.id : (this.#chef()?.id ?? ''), sujet: 'Réponse de l’utilisateur', texte: `« ${d.texte} » : ${choix}${etape?.genre === 'decision' ? this.#pretes([etape.id]) : ''}` }])
        return
      }
      case 'feu_vert':
        if (etape) this.#prevenirChef('app', `${nomEtape(etape)} à lancer`, `L’utilisateur a ajouté ${nomEtape(etape)} et veut la lancer. Ouvre une fenêtre dès maintenant${etape.ia ? `, avec l'IA ${etape.ia}` : ''}.`)
        return
      case 'trois_retours':
        if (etape === undefined) return
        if (choix === 'Retirer') return this.#suivre(this.retirerEtape(etape.id))
        if (choix === 'Relancer') return this.#renvoyerAuteur(etape, 'L’utilisateur te demande de recommencer', this.#motifRenvoi(etape))
        return this.#suivre(this.#changerAgent(etape))
      case 'chef_arrete':
        return choix === 'Reprendre' ? this.#relancerChef('toi') : this.#remplacerChef()
      case 'projet_arrete':
        this.#relances = 0
        this.reprendreTout()
        if (this.#chef()?.tour === null || this.#chef() === undefined) this.#relancerChef('toi')
        return
      case 'fichier_suspect':
      case 'fichier_illisible': {
        const op = etape && this.#operation(etape.id, 'rendu')
        if (etape && op) this.#suivre(this.#finirRendu(etape.id, op, choix === 'L’inclure' ? 'inclure' : choix === 'Ne pas l’inclure' ? 'exclure' : 'verifier'))
        return
      }
      case 'fichiers_de_tony':
        if (etape) this.#lancerFusion(etape.id)
        return
      case 'travail_restant':
      case 'approbation':
        return
    }
  }

  // ---------- Ce que les outils signalent ----------

  sessionConnue(fenetreId: string, session: string, journal: string | null): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || f.session === session) return
    this.#noter('fenetre.session', 'app', journal === null ? { session } : { session, journal }, this.#de(f))
  }

  tourCommence(fenetreId: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte) return
    this.#ontEcrit.delete(fenetreId)
    this.#noter('tour.commence', f.nom, {}, this.#de(f))
  }

  tourFini(fenetreId: string, fin: Donnees<'tour.fini'>['fin'], o: { dernierTexte?: string | null; jusqua?: number } = {}): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte) return
    if (fin === 'normale') this.#consigneComprise(f.id)
    // Une question posée à l’utilisateur en fin de tour doit survivre à un changement de chef.
    if (f.role === 'chef' && fin === 'normale' && o.dernierTexte) this.#o.journal.regler(`mots:${this.projetId}`, enTexte(o.dernierTexte).slice(-4000))
    this.#noter('tour.fini', f.nom, o.jusqua === undefined ? { fin } : { fin, jusqua: o.jusqua }, this.#de(f))
    if (fin === 'normale') this.#verifierOubli(f, o.dernierTexte ?? null)
    else if (fin === 'quota' && f.role !== 'chef' && this.#o.accord() === 'jamais') return this.#releverAgent(f, o.jusqua)
    else if (fin !== 'echap' && f.role !== 'chef') {
      this.#prevenirChef('app', `${f.nom} : ${fin === 'quota' ? 'quota épuisé' : 'erreur'}`, `${f.nom} (${f.ia}) s'est arrêté sur ${this.#nomEtapeDe(f)} : ${fin === 'quota' ? `quota épuisé${o.jusqua ? `, reprise vers ${heure(o.jusqua)}. L'app le relancera à cette heure` : ''}` : `erreur de l'outil. ${o.dernierTexte ? enResume(o.dernierTexte) : ''}`}. Tu peux aussi confier l'étape à une autre IA.`)
    }
    // Sans quota, le réveiller ne ferait que l'arrêter de nouveau : `surveiller` s'en charge à l'heure dite.
    if (fin === 'quota') return f.role === 'chef' ? this.#releverChef(f.id, o.jusqua) : undefined
    this.#o.lanceur.reveiller(fenetreId)
  }

  /**
   * Agent sans quota : une autre IA reprend son étape dans le même dossier. Aucune n'est libre, ou l'attente est
   * courte : il fait une vraie pause, et `surveiller` le relance à l'heure. Dans les deux cas le chef dort.
   */
  #releverAgent(f: FenetreConnue, jusqua = Infinity): void {
    if (jusqua - this.#maintenant() < ATTENTE_QUOTA_MS) return
    const autre = this.#autreIa(f.role, f.etapeId, new Set([f.ia]))
    if (autre !== undefined) this.#suivre(this.#basculer(f, autre, `${f.ia} n'a plus de quota`))
  }

  /** Une IA qui peut prendre ce rôle maintenant. Jamais celle qui a fait le travail pour le contrôler. */
  #autreIa(role: 'realisation' | 'controle' | 'chef', etapeId: string | null, sauf: ReadonlySet<string>): ConfigIa | undefined {
    const auteur = role === 'controle' && etapeId !== null ? this.#iaAuteur(etapeId) : undefined
    const chef = this.#chef()?.ia
    const libres = this.#o.ias().filter((i) => !sauf.has(i.id) && i.id !== auteur && !this.#sansQuota(i.id) && !(i.id === chef && this.#o.enReserve?.(i.id)))
    // Pour réaliser, de préférence pas l'IA qui contrôle déjà : elle garderait son contrôle en cours.
    const controleur = role === 'realisation' && etapeId !== null ? this.#fenetresDe(etapeId).find((x) => x.role === 'controle')?.ia : undefined
    return libres.find((i) => i.id !== controleur) ?? libres[0]
  }
  /** Ce contrôleur jugerait le travail de sa propre IA, alors qu'une autre existe. */
  #memeIa(f: FenetreConnue, auteur: string | undefined): boolean {
    return f.role === 'controle' && f.ia === auteur && this.#o.ias().length > 1
  }
  #iaAuteur(etapeId: string): string | undefined {
    const { rendu } = this.#etat.etapes.get(etapeId)!
    return rendu === null ? undefined : this.#etat.fenetres.get(rendu.fenetreId)?.ia
  }

  /** Une autre IA continue l'étape : même consigne, même dossier. */
  async #basculer(f: FenetreConnue, ia: ConfigIa, raison: string): Promise<void> {
    const refus = await this.#reconfier(f, ia.id, 'app', `${f.nom} (${f.ia}) laisse sa place à ${ia.id} : ${raison}`)
    if (refus !== null && !this.#arretee) this.#prevenirChef('app', `${f.nom} n'a pas pu être remplacé`, `${raison}. ${refus}`)
  }

  /** Chef sans quota pour longtemps : en full auto, une autre IA prend la suite avec l'état du projet. */
  #releverChef(fenetreId: string, jusqua = Infinity): void {
    if (this.#o.accord() !== 'jamais' || jusqua - this.#maintenant() < ATTENTE_QUOTA_MS || !this.#resteATerminer()) return
    const f = this.#etat.fenetres.get(fenetreId)!
    const autre = this.#o.ias().find((i) => i.id !== f.ia && !this.#sansQuota(i.id))
    if (autre === undefined || !this.#peutRelancerChef()) return
    this.#reprisesChef.push(this.#maintenant())
    this.#suivre(this.#remplacerPar(f, autre, `${f.ia} n'a plus de quota`))
  }

  async #remplacerPar(f: FenetreConnue, ia: ConfigIa, raison: string): Promise<void> {
    await this.#fermerFenetre(f, 'app', `${f.nom} (${f.ia}) laisse sa place : ${raison}`)
    if (this.#arretee || this.#chef() !== undefined) return
    this.#ouvrirChef(ia.id, this.#suiteDuChef(raison))
    const neuf = this.#chef()
    if (neuf !== undefined) this.#o.journal.transferer(f.id, neuf.id)
  }

  #sansQuota(ia: string): boolean {
    const a = this.#maintenant()
    return this.#o.sansQuota?.(ia) === true || [...this.#etat.fenetres.values()].some((f) => f.ia === ia && f.ouverte && f.derniereFin === 'quota' && (f.jusqua ?? Infinity) > a)
  }
  #resteATerminer(): boolean {
    return [...this.#etat.phases.values()].some((p) => !p.terminee) || [...this.#etat.etapes.values()].some((e) => !e.terminee && !e.retiree)
  }

  /** Ce qu'un chef neuf doit savoir : la demande de l’utilisateur, l'état du projet, la note de l'ancien. Rien d'autre à relire. */
  #suiteDuChef(raison: string): string {
    const faits = this.#o.journal.lire(this.projetId)
    const toutes = faits.flatMap((e) => (e.type === 'consigne.donnee' ? [e.donnees.texte] : []))
    // La première fixe le projet, les dernières l'actualité ; celles du milieu sont dans l'historique.
    const consignes = toutes.length > 6 ? [toutes[0]!, ...toutes.slice(-5)] : toutes
    const questions = new Map(faits.flatMap((e) => (e.type === 'demande.ouverte' && e.donnees.genre === 'question' ? [[e.donnees.demandeId, e.donnees.texte] as const] : [])))
    const reponses = faits.flatMap((e) => (e.type === 'demande.repondue' && questions.has(e.donnees.demandeId) ? [`- ${questions.get(e.donnees.demandeId)} : ${e.donnees.choix}`] : [])).slice(-8)
    const mots = this.#o.journal.reglage(`mots:${this.projetId}`)
    const note = this.#o.journal.reglage(`note:${this.projetId}`)
    return `Tu prends la suite d'un autre chef (${raison}). Le projet est déjà découpé : ne recrée aucune phase ni étape qui existe.

Ce que l’utilisateur a demandé :
${consignes.join('\n\n--- Ensuite, il a ajouté :\n')}

État du projet :
${this.#resumer(null)}
${note ? `\nSa note :\n${note}\n` : ''}${reponses.length > 0 ? `\nRéponses de l’utilisateur :\n${reponses.join('\n')}\n` : ''}${mots ? `\nSes derniers mots à l’utilisateur :\n${mots}\n` : ''}
Un détail manque : chercher, plutôt que tout relire. Commence par lire_messages, puis fais avancer ce qui attend.`
  }

  /** Entre deux phases, le chef peut repartir à neuf sans rien perdre. */
  get entreDeuxPhases(): boolean {
    return this.#etat.phases.size > 0 && !this.#resteATerminer()
  }

  /**
   * De quoi rouvrir cet agent dans une conversation neuve. Après une longue pause, tout serait relu au prix fort.
   * `null` : sa consigne n'existe plus, il garde sa conversation.
   */
  consigneNeuve(fenetreId: string): string | null {
    const f = this.#etat.fenetres.get(fenetreId)
    const p = this.#etat.projet
    if (f === undefined || p === null) return null
    if (f.role === 'chef') return consigneChef({ projet: p.nom, ias: this.#o.ias(), fullAuto: this.#o.accord() === 'jamais', texte: this.#suiteDuChef('conversation devenue trop longue ou trop ancienne') })
    const premiere = this.#o.journal.texteDe(`consigne:${f.id}`)
    const etape = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
    if (premiere === undefined || etape === undefined) return null
    return `${premiere}\n\nTu reprends ce travail dans une conversation neuve : regarde d'abord ce qui est déjà fait dans ce dossier (git log, git status), puis lire_messages.${f.role === 'realisation' && this.#motifRenvoi(etape) ? `\n${this.#motifRenvoi(etape)}` : ''}`
  }

  /** L'app l'a déjà relancé une fois et il reste figé : quelqu'un doit prendre sa place. */
  agentFige(fenetreId: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte || f.muette) return
    this.#noter('fenetre.muette', 'app', {}, this.#de(f))
    if (f.role !== 'chef') return this.#prevenirChef('app', `${f.nom} ne répond plus`, `${f.nom} (${f.ia}) est figé sur ${this.#nomEtapeDe(f)}. L'app l'a déjà relancé une fois. Remplace-le : fermer_fenetre, puis ouvrir_fenetre. Son dossier est gardé.`)
    const ia = this.#ia(f.ia)
    if (this.#o.accord() !== 'jamais' || ia === undefined || !this.#peutRelancerChef()) return
    this.#reprisesChef.push(this.#maintenant())
    this.#suivre(this.#remplacerPar(f, ia, 'il ne répondait plus'))
  }

  /** L'app ferme un agent figé et rouvre la même conversation : l'historique le montre. */
  relance(fenetreId: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte) return
    this.#ecrire([this.#fait('fenetre.fermee', 'app', { raison: 'app' }, { ...this.#de(f), resume: `${f.nom} ne répondait plus` }), this.#fait('reprise', 'app', {}, this.#de(f))])
  }

  /** « Réveiller » : sans passer par le chef, donc sans jetons pour lui. */
  reveillerFenetre(fenetreId: string): void {
    if (this.#etat.fenetres.get(fenetreId)?.ouverte) this.#o.lanceur.relancer(fenetreId)
  }

  /** « Remplacer » : un nouvel agent reprend la même consigne, dans le même dossier. Rend un refus éventuel. */
  async remplacerFenetre(fenetreId: string): Promise<string | null> {
    const f = this.#etat.fenetres.get(fenetreId)
    return f === undefined ? 'Seul un agent se remplace.' : this.#reconfier(f, f.ia, 'toi')
  }

  async #reconfier(f: FenetreConnue, ia: string, par: 'toi' | 'app', resume?: string): Promise<string | null> {
    if (f.role === 'chef' || f.etapeId === null) return 'Seul un agent se remplace.'
    const consigne = this.#o.journal.texteDe(`consigne:${f.id}`)?.split(DEBUT_CONSIGNE)[1]
    if (consigne === undefined) return 'Sa consigne n’existe plus : demande au chef.'
    if (f.ouverte) await this.#fermerFenetre(f, par, resume)
    if (this.#arretee) return null
    const r = await this.#outilOuvrir({ etape: f.etapeId, ia, role: f.role, consigne })
    return r.refus ? r.texte : null
  }

  /** L'agent est au repos et n'a plus rien envoyé depuis longtemps alors qu'un tour était en cours. */
  sansNouvelles(fenetreId: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f?.ouverte && !f.muette) this.#noter('fenetre.muette', 'app', {}, this.#de(f))
  }

  /** Le programme s'est arrêté, sans que l'app l'ait demandé. */
  fenetreMorte(fenetreId: string, code: number | null, erreur?: string): void {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte || this.#enFermeture.has(fenetreId) || this.#arretee) return
    this.#noter('fenetre.fermee', 'app', code === null ? { raison: 'morte' } : { raison: 'morte', code }, { ...this.#de(f), resume: erreur ?? `${f.nom} s'est arrêté` })
    this.#oublis.delete(fenetreId)
    if (f.role === 'chef') return this.#chefArrete()
    const etape = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
    if (etape === undefined || etape.terminee || etape.retiree) return
    const fini = f.role === 'controle' ? etape.verdict !== null : etape.rendu?.fenetreId === f.id && etape.verdict?.conforme !== false && etape.renvoi === null
    if (fini) return
    this.#prevenirChef('app', `${nomEtape(etape)} interrompue`, `${f.nom} s'est arrêté avant de ${f.role === 'controle' ? 'donner son verdict sur' : 'rendre'} ${nomEtape(etape)}${erreur ? ` (${erreur})` : ''}. Rouvre une fenêtre : son dossier est gardé et le suivant y continuera.`)
  }

  /** Un outil demande l'accord. Rend la décision, tout de suite ou quand L’utilisateur a cliqué. */
  accord(fenetreId: string, outil: string, detail: unknown): { decision: Promise<'oui' | 'non' | 'laisser'>; annuler: () => void } {
    const tout = (d: 'oui' | 'non' | 'laisser') => ({ decision: Promise.resolve(d), annuler: () => {} })
    const f = this.#etat.fenetres.get(fenetreId)
    if (this.#o.accord() === 'jamais') return tout('oui')
    if (f === undefined || !f.ouverte || this.#arretee) return tout('laisser')
    const regle = empreinte(outil, detail)
    if (this.#regles().includes(regle)) return tout('oui')
    const demandeId = `accord:${randomUUID()}:${regle}`
    this.#noter('demande.ouverte', f.nom, { demandeId, genre: 'accord', texte: decrire(outil, detail), choix: ['Autoriser', 'Toujours autoriser', 'Refuser'] }, { ...this.#de(f), resume: `Demande l'accord : ${decrire(outil, detail)}` })
    const decision = new Promise<'oui' | 'non' | 'laisser'>((fin) => this.#accords.set(demandeId, fin))
    return {
      decision,
      // L'outil n'attend plus : L’utilisateur a répondu dans le terminal, ou l'agent a été interrompu.
      annuler: () => {
        this.#accords.delete(demandeId)
        if (this.#etat.demandes.has(demandeId)) this.#noter('demande.repondue', 'app', { demandeId, choix: 'Dans le terminal' }, this.#de(f))
      },
    }
  }

  // ---------- Les outils donnés aux agents ----------

  async appeler(fenetreId: string, outil: string, a: Record<string, unknown>): Promise<Reponse> {
    const f = this.#etat.fenetres.get(fenetreId)
    if (f === undefined || !f.ouverte || this.#arretee) return non('cette fenêtre est fermée')
    this.#consigneComprise(f.id)
    const reserve = ['noter_etat', 'creer_phase', 'terminer_phase', 'creer_etape', 'modifier_etape', 'ouvrir_fenetre', 'fermer_fenetre', 'fusionner_etape', 'demander_a_tony']
    if (reserve.includes(outil) && f.role !== 'chef') return non('seul le chef peut le faire. Écris-lui avec envoyer_message')
    try {
      switch (outil) {
        case 'lire_projet': return ok(this.#resumer(f))
        case 'creer_phase': return this.#outilCreerPhase(f, a as { nom: string })
        case 'terminer_phase': return this.#outilTerminerPhase(f, a as { phase?: string })
        case 'creer_etape': return this.#outilCreerEtape(f, a as never)
        case 'modifier_etape': return await this.#outilModifierEtape(f, a as never)
        case 'lister_skills': return this.#outilListerSkills(a as { recherche?: string })
        case 'ouvrir_fenetre': return await this.#outilOuvrir(a as never)
        case 'fermer_fenetre': return await this.#outilFermer(a as { nom: string })
        case 'rendre_etape': return await this.#outilRendre(f, a as never)
        case 'controler_etape': return await this.#outilControler(f, a as never)
        case 'fusionner_etape': return this.#outilFusionner(a as { etape: string })
        case 'envoyer_message': return this.#outilEnvoyer(f, a as { a: string; sujet: string; texte: string })
        case 'lire_messages': return this.#outilLire(f)
        case 'demander_a_tony': return this.#outilDemander(f, a as never)
        case 'chercher': {
          const trouves = this.#o.journal.chercher(this.projetId, (a as { mots: string }).mots, 15)
          return ok(trouves.length === 0 ? 'Rien trouvé avec ces mots.' : trouves.map((e) => `${new Date(e.a).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} ${e.acteur}${e.etapeId === undefined ? '' : ` ${this.#etat.etapes.get(e.etapeId)?.code ?? ''}`} : ${e.resume}`).join('\n'))
        }
        case 'noter_etat':
          this.#o.journal.regler(`note:${this.projetId}`, enTexte((a as { note: string }).note))
          return ok('Note gardée.')
        default: return non(`outil inconnu : ${outil}`)
      }
    } catch (e) {
      this.#o.surErreur?.(e)
      this.#noter('erreur', 'app', { texte: `${outil} : ${(e as Error).message}` }, { ...this.#de(f), resume: `${outil} a échoué` })
      return non(`l'app n'a pas pu le faire : ${enResume((e as Error).message)}`)
    }
  }

  #outilCreerPhase(f: FenetreConnue, a: { nom: string }): Reponse {
    const deja = [...this.#etat.phases.values()].find((p) => memeTexte(p.nom, a.nom))
    if (deja !== undefined) return deja.terminee ? non(`la phase « ${deja.nom} » est terminée, choisis un autre nom`) : ok(`La phase « ${deja.nom} » existe déjà.`)
    this.#creerPhase(a.nom, f)
    return ok(`Phase « ${enResume(a.nom)} » créée. Ajoute ses étapes avec creer_etape.`)
  }

  #outilTerminerPhase(f: FenetreConnue, a: { phase?: string }): Reponse {
    const phase = this.#phase(a.phase)
    if (phase === undefined) return non('phase inconnue')
    if (phase.terminee) return ok('Phase déjà terminée.')
    const restantes = [...this.#etat.etapes.values()].filter((e) => e.phaseId === phase.id && !e.terminee && !e.retiree)
    if (restantes.length > 0) return non(`il reste ${restantes.map(nomEtape).join(', ')}`)
    this.#noter('phase.terminee', f.nom, {}, { ...this.#de(f), phaseId: phase.id, source: 'declare', resume: `${phase.nom} terminée` })
    this.#o.journal.effacerMessages(this.projetId, phase.id)
    return ok(`Phase « ${phase.nom} » terminée.`)
  }

  #outilCreerEtape(f: FenetreConnue, a: { titre: string; code?: string; phase?: string; genre?: Etape['genre']; apres?: string[]; zone?: string[] }): Reponse {
    let phase = this.#phase(a.phase)
    if (phase === undefined && a.phase !== undefined) return non(`phase « ${a.phase} » inconnue. Crée-la avec creer_phase`)
    if (phase?.terminee) return non(`la phase « ${phase.nom} » est terminée. Crée une nouvelle phase`)
    phase ??= this.#etat.phases.get(this.#creerPhase('Travail', f))!
    if (a.code !== undefined && this.#etape(a.code) !== undefined) return non(`le code ${a.code} est déjà pris`)
    const apres = this.#etapes(a.apres ?? [])
    if ('inconnue' in apres) return non(`étape « ${apres.inconnue} » inconnue`)
    const code = a.code ?? this.#nouveauCode(phase.id)
    this.#noter('etape.creee', f.nom, { code, titre: a.titre, genre: a.genre ?? 'tache', apres: apres.ids, zone: a.zone ?? [] }, { ...this.#de(f), phaseId: phase.id, etapeId: randomUUID(), source: 'declare', resume: `${code} ${a.titre}` })
    return ok(`Étape ${code} créée.`)
  }

  async #outilModifierEtape(f: FenetreConnue, a: { etape: string; titre?: string; apres?: string[]; retirer?: boolean }): Promise<Reponse> {
    const etape = this.#etape(a.etape)
    if (etape === undefined) return non(`étape « ${a.etape} » inconnue`)
    if (etape.terminee) return non(`${nomEtape(etape)} est terminée. Crée une étape liée`)
    if (a.retirer) {
      await this.retirerEtape(etape.id, f)
      return ok(`${nomEtape(etape)} retirée. Son travail est gardé dans sa branche Git${this.#brancheDe(etape.id)}.${this.#dependantes(etape.id)}`)
    }
    const faits: NouvelEvenement[] = []
    if (a.apres !== undefined) {
      const apres = this.#etapes(a.apres)
      if ('inconnue' in apres) return non(`étape « ${apres.inconnue} » inconnue`)
      if (this.#boucle(etape.id, apres.ids)) return non('ces étapes s’attendraient entre elles sans fin')
      faits.push(this.#fait('etape.reliee', f.nom, { apres: apres.ids }, { ...this.#de(f), etapeId: etape.id, source: 'declare' }))
    }
    if (a.titre !== undefined) faits.push(this.#fait('etape.renommee', f.nom, { titre: a.titre }, { ...this.#de(f), etapeId: etape.id, source: 'declare' }))
    if (faits.length === 0) return non('rien à changer')
    this.#ecrire(faits)
    return ok('Modifié.')
  }

  #outilListerSkills(a: { recherche?: string }): Reponse {
    const { total, items } = listerSkills(this.#o.skillsLivres, a.recherche, 30)
    if (items.length === 0) return ok(a.recherche ? `Aucun skill trouvé pour « ${a.recherche} ».` : 'Aucun skill disponible.')
    const lignes = items.map((s) => `- ${s.nom}${s.description ? ` : ${s.description}` : ''}`)
    const suite = total > items.length ? `\n… ${total - items.length} autre(s). Précise avec recherche.` : ''
    return ok(`${total} skill(s) disponible(s) (3 max par agent) :\n${lignes.join('\n')}${suite}`)
  }

  async #outilOuvrir(a: { etape: string; ia: string; role?: 'realisation' | 'controle'; consigne: string; skills?: readonly string[]; controle?: { ia: string; consigne: string; skills?: readonly string[] }; malgre_zone?: boolean }): Promise<Reponse> {
    const demandee = this.#ia(a.ia)
    if (demandee === undefined) return non(`IA « ${a.ia} » inconnue. Disponibles : ${this.#o.ias().map((i) => i.id).join(', ')}`)
    const voulue = this.#etape(a.etape)
    if (voulue === undefined) return non(`étape « ${a.etape} » inconnue`)
    if (a.controle !== undefined && this.#ia(a.controle.ia) === undefined) return non(`IA « ${a.controle.ia} » inconnue pour le contrôle`)
    const resolus = resoudreSkills(a.skills ?? [], this.#o.skillsLivres)
    if (resolus.inconnus.length > 0) return non(`skill(s) inconnu(s) : ${resolus.inconnus.join(', ')}. Appelle lister_skills.`)
    if (a.controle?.skills !== undefined) {
      const resolusControle = resoudreSkills(a.controle.skills, this.#o.skillsLivres)
      if (resolusControle.inconnus.length > 0) return non(`skill(s) de contrôle inconnu(s) : ${resolusControle.inconnus.join(', ')}. Appelle lister_skills.`)
    }
    // Deux appels en même temps pour la même étape : le second voit le résultat du premier.
    return this.#seul(`etape:${voulue.id}`, async () => {
      const etape = this.#etat.etapes.get(voulue.id)!
      const role = a.role ?? 'realisation'
      if (etape.terminee) return non(`${nomEtape(etape)} est déjà terminée`)
      if (etape.retiree) return non(`${nomEtape(etape)} a été retirée`)
      if (etape.genre === 'decision') return non(this.#o.accord() === 'jamais' ? 'c’est une décision : tranche, puis rendre_etape avec ton choix' : 'c’est une décision : utilise demander_a_tony')
      if (!etape.feuVert) return non(`${nomEtape(etape)} attend le feu vert de l’utilisateur`)
      const attendues = etape.apres.map((x) => this.#etat.etapes.get(x)!).filter((e) => !e.terminee)
      if (attendues.length > 0) return non(`il faut d'abord terminer ${attendues.map(nomEtape).join(', ')}`)
      const deja = this.#fenetresDe(etape.id).find((x) => x.role === role)
      if (deja !== undefined) return non(`${deja.nom} s'en occupe déjà. Écris-lui avec envoyer_message`)
      const seule = this.#o.ias().length === 1
      const { ia, pourquoi } = this.#delester(demandee, etape, role)

      const nom = nouveauNom(this.#nomsPris())
      this.#nomsReserves.add(nom)
      const fenetreId = randomUUID()
      if (role === 'controle') {
        const { rendu } = etape
        if (rendu?.commit == null) return non(`${nomEtape(etape)} n'a rien rendu à contrôler`)
        if (etape.verdict?.conforme) return non(`${nomEtape(etape)} est déjà conforme : fusionner_etape`)
        const auteur = this.#etat.fenetres.get(rendu.fenetreId)!
        const dossier = await this.#seul('dossiers', () => this.#o.depot.ouvrirControle(nom, rendu.commit!))
        const fichiers = await this.#o.depot.fichiers(rendu.commit)
        const texte = consigneControle({ nom, etape: nomEtape(etape), auteur: auteur.nom, resume: this.#resumeDuRendu(etape), fichiers, tester: this.#etat.projet!.tester, texte: a.consigne, regles: autresRegles(dossier, ia.outil), skills: resolus.trouves })
        this.#ouvrir({ fenetreId, nom, ia, role, dossier, etape, texte, skills: resolus.trouves.map((s) => s.nom) })
        return ok(`${nom} (${ia.id}${pourquoi}) contrôle ${nomEtape(etape)}. Tu seras prévenu.`)
      }

      const meme = a.malgre_zone ? [] : this.#memeZone(etape)
      if (meme.length > 0) return non(`${meme.join(' ; ')}. Attends, ou confirme avec malgre_zone: true`)
      // Un agent parti sans finir : le suivant continue dans son dossier, rien n'est perdu.
      const precedente = [...this.#etat.fenetres.values()].filter((x) => x.etapeId === etape.id && x.role === 'realisation').at(-1)
      const suite = precedente !== undefined && existsSync(precedente.dossier)
      const { dossier, branche } = suite ? { dossier: precedente.dossier, branche: '' } : await this.#seul('dossiers', () => this.#o.depot.ouvrirRealisation(etape.code || etape.titre, nom))
      const p = this.#etat.projet!
      const texte = consigneRealisation({ nom, etape: nomEtape(etape), zone: etape.zone, preparer: p.preparer, tester: p.tester, suite, regles: autresRegles(dossier, ia.outil), skills: resolus.trouves, texte: suite && (etape.verdict || etape.renvoi) ? `${a.consigne}\n\n${this.#motifRenvoi(etape)}` : a.consigne })
      if (a.controle !== undefined) this.#o.journal.regler(`controle:${etape.id}`, JSON.stringify(a.controle))
      this.#ouvrir({ fenetreId, nom, ia, role, dossier, etape, texte, skills: resolus.trouves.map((s) => s.nom), ...(branche ? { branche } : {}) })
      // Un contrôleur de la même IA ne peut plus juger ce travail : un autre s'ouvrira au prochain rendu.
      const juge = this.#fenetresDe(etape.id).find((x) => x.role === 'controle' && x.ia === ia.id)
      if (juge !== undefined && !seule) await this.#fermerFenetre(juge, 'app', `${juge.nom} laisse le contrôle : ${ia.id} réalise maintenant l'étape`)
      return ok(`${nom} (${ia.id}${pourquoi}) commence ${nomEtape(etape)}. Tu seras prévenu.`)
    })
  }

  /** L'IA du chef approche de sa réserve, ou celle demandée est vide : le travail neuf part ailleurs. Ce qui est en cours n'est pas touché. */
  #delester(ia: ConfigIa, etape: Etape, role: 'realisation' | 'controle'): { ia: ConfigIa; pourquoi: string } {
    // Une IA ne relit jamais son propre travail, même si le chef le demande.
    if (role === 'controle' && ia.id === this.#iaAuteur(etape.id)) {
      const autre = this.#autreIa(role, etape.id, new Set()) ?? this.#o.ias().find((i) => i.id !== ia.id)
      return autre === undefined ? { ia, pourquoi: '' } : { ia: autre, pourquoi: `, à la place de ${ia.id} qui a fait ce travail` }
    }
    const reserve = ia.id === this.#chef()?.ia && this.#o.enReserve?.(ia.id) === true
    // Une IA choisie par l’utilisateur pour cette étape reste la sienne.
    if ((role === 'realisation' && etape.ia === ia.id) || (!reserve && !this.#sansQuota(ia.id))) return { ia, pourquoi: '' }
    const autre = this.#autreIa(role, etape.id, new Set([ia.id]))
    return autre === undefined ? { ia, pourquoi: '' } : { ia: autre, pourquoi: `, à la place de ${ia.id} ${reserve ? 'dont le reste est gardé pour toi' : 'sans quota'}` }
  }

  /** Pour changer d'agent : le suivant continuera dans le même dossier. */
  async #outilFermer(a: { nom: string }): Promise<Reponse> {
    const f = this.#presente(a.nom)
    if (f === undefined) return non(`${a.nom} n'est pas là`)
    if (f.role === 'chef') return non('c’est toi')
    await this.#fermerFenetre(f, 'app')
    return ok(`${f.nom} est fermé. Son travail est gardé : ouvrir_fenetre sur la même étape le confie au suivant.`)
  }

  async #outilRendre(f: FenetreConnue, a: { resume: string; etape?: string; sans_fichier?: string }): Promise<Reponse> {
    if (f.role === 'chef') return this.#rendreDecision(f, a)
    if (f.role !== 'realisation' || f.etapeId === null) return non('tu contrôles cette étape : utilise controler_etape')
    return this.#seul(`etape:${f.etapeId}`, async () => {
      const etape = this.#etat.etapes.get(f.etapeId!)!
      if (etape.retiree) return non('cette étape a été retirée. Arrête-toi là')
      if (etape.terminee) return ok('Déjà terminée. Tu peux t’arrêter.')
      if (this.#operation(etape.id, 'rendu') !== undefined) return ok('Ton rendu est déjà en cours. Termine ton tour.')
      const operation = `rendu:${randomUUID()}`
      const examen = await this.#o.depot.examiner(f.dossier)
      if (examen.conflits.length > 0) return non(`il reste des marques de conflit (<<<<<<<) dans ${examen.conflits.slice(0, 10).join(', ')}. Règle-les, puis rends de nouveau`)
      const commit = await this.#o.depot.tete(f.dossier)
      const rienDeNeuf = examen.modifies.length === 0 && (etape.rendu?.commit === commit || (await this.#o.depot.dansLaPrincipale(commit)))
      if (rienDeNeuf && etape.rendu?.commit === commit) return non(`rien n’a changé depuis ton dernier rendu. Fais les corrections demandées, puis rends de nouveau. Déjà faites, ou pas d’accord : écris à ${this.#fenetresDe(etape.id).find((x) => x.role === 'controle')?.nom ?? '@chef'} avec la preuve, il peut revoir son verdict`)
      if (rienDeNeuf && etape.genre === 'tache' && !a.sans_fichier) return non('aucun fichier modifié dans ton dossier. Si c’est normal, rappelle rendre_etape avec sans_fichier: la raison')
      // Vérifié au dernier moment, sans attente entre la question et l'écriture : la fusion a pu partir entre-temps.
      if (this.#operation(etape.id, 'fusion') !== undefined || this.#etat.etapes.get(etape.id)?.terminee) return ok('Ton travail est contrôlé et en cours de fusion. Arrête-toi là.')
      this.#ecrire([this.#fait('rendu.prevu', f.nom, { operation }, { ...this.#de(f), id: operation, source: 'declare', resume: a.sans_fichier ? `${a.resume} (sans fichier : ${a.sans_fichier})` : a.resume })])
      return this.#finirRendu(etape.id, operation, 'demander')
    })
  }

  /** Termine un rendu déjà annoncé : appelée tout de suite, après une réponse de l’utilisateur, ou après une coupure. */
  async #finirRendu(etapeId: string, operation: string, suspects: 'demander' | 'inclure' | 'exclure' | 'verifier'): Promise<Reponse> {
    const prevu = this.#o.journal.evenement(operation)
    const f = prevu && this.#etat.fenetres.get(prevu.fenetreId!)
    const etape = this.#etat.etapes.get(etapeId)
    if (prevu === undefined || f === undefined || etape === undefined) return non('ce rendu n’existe plus')
    return this.#pendant(async () => {
      const examen = await this.#o.depot.examiner(f.dossier)
      const auto = this.#o.accord() === 'jamais'
      if (examen.illisibles.length > 0) {
        const liste = examen.illisibles.slice(0, 10).join(', ')
        if (auto) return this.#arreterRendu(f, etapeId, operation, `fichiers impossibles à lire : ${liste}`)
        this.#demander('fichier_illisible', `${f.nom} rend ${nomEtape(etape)}, mais l’app ne peut pas lire : ${liste}`, ['Réessayer', 'Voir les fichiers'], { etapeId, fenetreId: f.id })
        return ok('L’utilisateur doit vérifier un fichier. Termine ton tour, l’app finira ton rendu.')
      }
      if (examen.suspects.length > 0 && !auto && (suspects === 'demander' || suspects === 'verifier')) {
        this.#demander('fichier_suspect', `${f.nom} rend ${nomEtape(etape)} avec un fichier qui ressemble à un secret ou qui est très gros : ${examen.suspects.slice(0, 10).join(', ')}`, ['Ne pas l’inclure', 'L’inclure'], { etapeId, fenetreId: f.id })
        return ok('L’utilisateur doit vérifier un fichier. Termine ton tour, l’app finira ton rendu.')
      }
      let commit: string | null
      try {
        commit = await this.#o.depot.enregistrer(f.dossier, { operation, auteur: `${f.nom} (${f.ia})`, message: `${nomEtape(etape)} : ${prevu.resume ?? ''}`, sauf: suspects === 'exclure' ? examen.suspects : [] })
      } catch (e) {
        if (!(e instanceof ErreurGit)) throw e
        return this.#arreterRendu(f, etapeId, operation, `le projet refuse l’enregistrement : ${e.detail.trim().slice(-1500)}`)
      }
      // Déjà dans la branche principale : rien à contrôler ni à fusionner.
      const fichiers = commit === null ? [] : await this.#o.depot.fichiers(commit)
      if (fichiers.length === 0) commit = null
      const rendue = this.#fait('etape.rendue', f.nom, { operation, commit, fichiers: fichiers.slice(0, 500), nbFichiers: fichiers.length, ...(prevu.source === 'constate' ? { automatique: true } : {}) }, {
        ...this.#de(f), source: prevu.source, resume: prevu.resume, id: `fin:${operation}`,
      })
      this.#oublis.delete(f.id)
      let controleur = commit === null ? undefined : this.#fenetresDe(etapeId).find((x) => x.role === 'controle')
      if (controleur !== undefined && this.#memeIa(controleur, f.ia)) {
        await this.#fermerFenetre(controleur, 'app', `${controleur.nom} laisse le contrôle : ${f.ia} a réalisé l'étape`)
        controleur = undefined
      }
      const ailleurs = horsZone(fichiers, etape.zone)
      const note = `${prevu.resume ?? ''}\n${fichiers.length} fichier(s) : ${fichiers.slice(0, 20).join(', ')}${ailleurs.length > 0 ? `\nHors de la zone prévue : ${ailleurs.slice(0, 20).join(', ')}` : ''}`
      if (commit === null) {
        this.#prevenir([{ de: f, vers: this.#chef()?.id ?? '', sujet: `${nomEtape(etape)} terminée, sans fichier`, texte: `${prevu.resume ?? ''}${this.#pretes([etapeId])}`, phaseId: etape.phaseId }], [rendue])
        this.#suivre(this.#ranger(etapeId))
        return ok('Rendu. Étape terminée.')
      }
      if (controleur !== undefined) {
        await this.#o.depot.replacer(controleur.dossier, commit)
        this.#prevenir([{ de: f, vers: controleur.id, sujet: `${nomEtape(etape)} à contrôler de nouveau`, texte: `Ton dossier est placé sur le nouveau travail.\n${note}`, phaseId: etape.phaseId }], [rendue])
      } else if (this.#controlePrevu(etapeId, f.ia) !== null) {
        this.#ecrire([rendue])
        // Ouvert juste après : cette étape est encore occupée par le rendu.
        this.#suivre(this.#outilOuvrir({ etape: etapeId, role: 'controle', ...this.#controlePrevu(etapeId, f.ia)! }).then((r) => {
          if (r.refus && attendControle(this.#etat.etapes.get(etapeId)!)) this.#prevenirChef('app', `${nomEtape(etape)} rendue`, `${note}\nLe contrôle prévu n'a pas pu s'ouvrir (${r.texte}). Fais-la contrôler par un autre agent.`, etape.phaseId)
        }))
      } else {
        this.#prevenir([{ de: f, vers: this.#chef()?.id ?? '', sujet: `${nomEtape(etape)} rendue`, texte: `${note}\nFais-la contrôler par un autre agent.`, phaseId: etape.phaseId }], [rendue])
      }
      return ok('Rendu enregistré. Termine ton tour : tu seras réveillé s’il y a des corrections.')
    })
  }

  /** Le contrôle annoncé par le chef. Son IA est vide, ou a fait le travail elle-même : une autre s'en charge. */
  #controlePrevu(etapeId: string, auteur: string): { ia: string; consigne: string; skills?: readonly string[] } | null {
    const prevu = JSON.parse(this.#o.journal.reglage(`controle:${etapeId}`) ?? 'null') as { ia: string; consigne: string; skills?: readonly string[] } | null
    const seule = this.#o.ias().length === 1
    if (prevu === null || (this.#ia(prevu.ia) !== undefined && !this.#sansQuota(prevu.ia) && (prevu.ia !== auteur || seule))) return prevu
    const autres = this.#o.ias().filter((i) => i.id !== auteur)
    // Toutes sans quota : celle-ci attendra sa remise à zéro. Se relire soi-même n'est jamais la solution.
    const autre = autres.find((i) => !this.#sansQuota(i.id)) ?? autres[0]
    return autre === undefined ? null : { ...prevu, ia: autre.id }
  }

  #arreterRendu(f: FenetreConnue, etapeId: string, operation: string, raison: string): Reponse {
    this.#noter('rendu.arrete', 'app', { operation, raison }, { ...this.#de(f), etapeId })
    return non(raison)
  }

  /** Une étape de décision : en full auto, c'est le chef qui tranche. */
  #rendreDecision(f: FenetreConnue, a: { resume: string; etape?: string }): Reponse {
    const etape = a.etape === undefined ? undefined : this.#etape(a.etape)
    if (etape === undefined) return non('précise l’étape')
    if (etape.genre !== 'decision') return non('les agents rendent eux-mêmes leur étape')
    if (etape.terminee) return ok('Déjà décidé.')
    if (this.#o.accord() !== 'jamais') return non('cette décision revient à l’utilisateur : demander_a_tony')
    this.#noter('etape.rendue', f.nom, { commit: null, fichiers: [], nbFichiers: 0 }, { ...this.#de(f), etapeId: etape.id, phaseId: etape.phaseId, source: 'declare', resume: a.resume })
    return ok(`Décision notée.${this.#pretes([etape.id])}`)
  }

  async #outilControler(f: FenetreConnue, a: { conforme: boolean; corrections?: string[]; ailleurs?: string[] }): Promise<Reponse> {
    if (f.role !== 'controle' || f.etapeId === null) return non('seul un contrôleur donne un verdict. Le chef en ouvre un avec le rôle controle')
    return this.#seul(`etape:${f.etapeId}`, async () => {
      const etape = this.#etat.etapes.get(f.etapeId!)!
      const entieres = (l: string[] = []): string[] => l.map((c) => enTexte(c).trim()).filter((c) => c !== '')
      const [corrections, ailleurs] = [entieres(a.corrections), entieres(a.ailleurs)]
      if (etape.terminee || etape.retiree) return ok('Cette étape est close. Tu peux t’arrêter.')
      if (!a.conforme && corrections.length + ailleurs.length === 0) return non('dis précisément ce qu’il faut corriger')
      const vu = await this.#o.depot.tete(f.dossier)
      if (etape.rendu?.commit !== vu) {
        const neuf = etape.rendu?.commit
        if (neuf == null || etape.renvoi !== null) return non('ce travail est en correction. Attends le prochain message, puis contrôle la nouvelle version')
        // Le nouveau travail est arrivé pendant que l'app était arrêtée : son dossier n'a pas suivi.
        await this.#o.depot.replacer(f.dossier, neuf)
        return non('le travail a changé depuis ton contrôle. Ton dossier est maintenant placé sur la nouvelle version : contrôle-la, puis rappelle controler_etape')
      }
      if (etape.verdict !== null) {
        if (etape.verdict.conforme || !a.conforme) return ok('Ton verdict est déjà noté.')
        // Il s'est trompé, ou l'auteur a prouvé que c'était déjà fait. Sauf si l'auteur est déjà en train de changer le travail.
        const auteur = this.#etat.fenetres.get(etape.rendu!.fenetreId)
        if (auteur?.ouverte && (auteur.tour !== null || this.#o.journal.messagesNonLus(auteur.id).length > 0)) return non(`${auteur.nom} travaille déjà sur tes corrections. Attends sa nouvelle version, ou qu'il ait fini`)
      }
      const verdict = this.#fait('controle.rendu', f.nom, { commit: vu, conforme: a.conforme, corrections: [...corrections, ...ailleurs.map((x) => `Hors de la zone : ${x}`)] }, { ...this.#de(f), source: 'declare', resume: a.conforme ? 'Conforme' : `À corriger : ${[...corrections, ...ailleurs].join(' ; ')}` })
      this.#oublis.delete(f.id)
      this.#ecrire([verdict])
      if (a.conforme) {
        // Rien à décider : l'app fusionne, et ne réveille le chef que s'il a quelque chose à faire ensuite.
        this.#lancerFusion(etape.id)
        return ok('Verdict noté : conforme. L’app fusionne. Termine ton tour.')
      }
      const auteur = this.#etat.fenetres.get(etape.rendu!.fenetreId)?.nom ?? 'l’auteur'
      if (ailleurs.length > 0) {
        this.#prevenirChef('app', `${nomEtape(etape)} : à régler ailleurs`, `${f.nom} a trouvé des points hors de la zone de ${auteur}, qui n'y peut rien :\n- ${ailleurs.join('\n- ')}\nConfie-les à une étape. Une fois fusionnés, écris à ${auteur} : « git merge ${this.#o.depot.principale}, puis rendre_etape ».`, etape.phaseId)
      }
      if (corrections.length > 0) this.#apresRetour(this.#etat.etapes.get(etape.id)!, `Corrections demandées par ${f.nom} :\n- ${corrections.join('\n- ')}\nDéjà fait, ou pas d'accord : écris à ${f.nom} avec la preuve, avant de changer quoi que ce soit.`)
      return ok('Corrections transmises. Termine ton tour : tu seras réveillé pour la nouvelle version.')
    })
  }

  #outilFusionner(a: { etape: string }): Reponse {
    const etape = this.#etape(a.etape)
    if (etape === undefined) return non(`étape « ${a.etape} » inconnue`)
    if (etape.terminee) return ok('Déjà fusionnée.')
    if (this.#operation(etape.id, 'fusion') !== undefined || this.#aFusionner.has(etape.id)) return ok('Fusion déjà en cours. Le résultat arrivera par message.')
    if (this.#operation(etape.id, 'rendu') !== undefined) return non(`${nomEtape(etape)} : son auteur est en train de rendre une nouvelle version`)
    if (etape.rendu?.commit == null) return non(`${nomEtape(etape)} n'a rien à fusionner`)
    if (etape.verdict?.conforme !== true) return non(`${nomEtape(etape)} n'a pas de contrôle conforme sur sa dernière version`)
    if ([...this.#etat.demandes.values()].some((d) => d.etapeId === etape.id && d.genre === 'fichiers_de_tony')) return non('L’utilisateur doit d’abord libérer ses fichiers. L’app reprendra seule')
    this.#lancerFusion(etape.id)
    return ok(`Fusion de ${nomEtape(etape)} lancée. Le résultat arrivera par message ; tu peux terminer ton tour.`)
  }

  #outilEnvoyer(f: FenetreConnue, a: { a: string; sujet: string; texte: string }): Reponse {
    const vers = this.#presente(a.a)
    if (vers === undefined) return non(`${a.a} n'est pas là. Présents : ${fenetresOuvertes(this.#etat).map((x) => x.nom).join(', ')}`)
    if (vers.id === f.id) return non('c’est toi')
    // Deux agents qui se répondent sans que rien n'avance brûlent du quota pour rien.
    const paire = [f.id, vers.id].sort().join(' ')
    const n = (this.#bavardages.get(paire) ?? 0) + 1
    if (n > MESSAGES_SANS_TRAVAIL) {
      if (n === MESSAGES_SANS_TRAVAIL + 1 && f.role !== 'chef' && vers.role !== 'chef') this.#prevenirChef('app', `${f.nom} et ${vers.nom} tournent en rond`, `${MESSAGES_SANS_TRAVAIL} messages de suite sans travail rendu. Dernier sujet : ${enResume(a.sujet)}. Tranche pour eux.`)
      this.#bavardages.set(paire, n)
      return non(`${MESSAGES_SANS_TRAVAIL} messages de suite sans que le travail avance. Fais avancer ton étape${f.role === 'chef' ? '' : ', le chef est prévenu'}`)
    }
    this.#bavardages.set(paire, n)
    this.#ontEcrit.add(f.id)
    this.#prevenir([{ de: f, vers: vers.id, sujet: a.sujet, texte: a.texte }])
    return ok('Envoyé.')
  }

  #outilLire(f: FenetreConnue): Reponse {
    const messages = this.#o.journal.messagesNonLus(f.id)
    if (messages.length === 0) return ok('Aucun nouveau message.')
    const texte = messages.map((m) => `De ${this.#nomDe(m.de)} — ${m.sujet}\n${m.texte}`).join('\n\n---\n\n')
    return ok(texte, () => this.#o.journal.marquerLus(messages.map((m) => m.id), this.#maintenant()))
  }

  #outilDemander(f: FenetreConnue, a: { question: string; choix: string[]; etape?: string }): Reponse {
    if (this.#o.accord() === 'jamais') return non('L’utilisateur est en full auto : décide toi-même et note ton choix')
    const etape = a.etape === undefined ? undefined : this.#etape(a.etape)
    if (a.etape !== undefined && etape === undefined) return non(`étape « ${a.etape} » inconnue`)
    if (etape?.terminee) return non(`${nomEtape(etape)} est déjà décidée`)
    this.#demander('question', a.question, a.choix, { etapeId: etape?.id, fenetreId: f.id }, f)
    return ok('Question posée à l’utilisateur. Avance sur le reste ou termine ton tour : sa réponse arrivera par message.')
  }

  // ---------- Fusion ----------

  #lancerFusion(etapeId: string): void {
    this.#aFusionner.add(etapeId)
    this.#suivre(this.#seul('fusion', () => this.#pendant(() => this.#fusionner(etapeId))).finally(() => this.#aFusionner.delete(etapeId)))
  }

  async #fusionner(etapeId: string, reprise?: string): Promise<void> {
    for (let essai = 1; essai <= ESSAIS_FUSION; essai++) {
      const base = await this.#o.depot.tetePrincipale()
      // À partir d'ici et jusqu'à l'écriture, aucune attente : personne ne peut rendre une autre version au milieu.
      const etape = this.#etat.etapes.get(etapeId)
      if (etape === undefined || etape.terminee || etape.retiree || etape.rendu?.commit == null || etape.verdict?.conforme !== true || (reprise === undefined && this.#operation(etapeId, 'rendu') !== undefined)) {
        // Une fusion reprise après une coupure n'a plus lieu d'être : ne pas la laisser ouverte pour toujours.
        if (reprise !== undefined) this.#noter('fusion.arretee', 'app', { operation: reprise, cause: 'erreur' }, { etapeId })
        return
      }
      const source = etape.rendu.commit
      const operation = reprise ?? `fusion:${randomUUID()}`
      reprise = undefined
      const de = { etapeId, phaseId: etape.phaseId }
      const testee = this.#o.journal.evenement(`testee:${operation}`)
      if (this.#o.journal.evenement(operation) === undefined) {
        this.#ecrire([this.#fait('fusion.prevue', 'app', { operation, source, base }, { ...de, id: operation })])
      }
      const { preparer, tester } = this.#etat.projet!
      let r: ResultatFusion | { etat: 'erreur'; texte: string }
      try {
        r = await this.#o.depot.fusionner({
          operation, source, message: `Fusionne ${nomEtape(etape)}`,
          ...(testee?.type === 'fusion.testee' ? { dejaTestee: { commit: testee.donnees.commit, resultat: testee.donnees.resultat === 'sans_test' ? 'sans_test' as const : 'reussi' as const } } : {}),
          ...(preparer ? { preparer: (d: string) => this.#o.executer(preparer, d, TESTS_MAX_MS) } : {}),
          ...(tester ? { tester: (d: string) => this.#o.executer(tester, d, TESTS_MAX_MS) } : {}),
          noter: (commit, resultat) => void this.#ecrire([this.#fait('fusion.testee', 'app', { operation, commit, resultat }, { ...de, id: `testee:${operation}` })]),
        })
      } catch (e) {
        r = { etat: 'erreur', texte: (e as Error).message }
      }
      if (this.#arretee) return // l'app se ferme : l'opération sera reprise au démarrage

      if (r.etat === 'fusionnee') {
        const faite = this.#fait('travail.fusionne', 'app', { operation, source, commit: r.commit }, { ...de, id: `fin:${operation}`, resume: `${nomEtape(etape)} fusionnée dans ${this.#o.depot.principale}${r.test === 'sans_test' ? ', sans test' : ''}` })
        this.#ecrire([faite])
        const suite = this.#suiteApres(etapeId)
        if (suite !== null) this.#prevenirChef('app', `${nomEtape(etape)} fusionnée`, `Dans ${this.#o.depot.principale}${r.test === 'sans_test' ? ', sans test' : ', tests réussis'}.${suite}`, etape.phaseId)
        await this.#ranger(etapeId)
        return
      }
      const cause = r.etat
      this.#ecrire([this.#fait('fusion.arretee', 'app', { operation, cause }, { ...de, id: `fin:${operation}`, resume: `Fusion de ${nomEtape(etape)} arrêtée` })])
      if (r.etat === 'main_a_bouge') continue
      if (r.etat === 'erreur') {
        this.#noter('erreur', 'app', { texte: r.texte }, { ...de, resume: `Fusion de ${nomEtape(etape)} : ${enResume(r.texte)}` })
        return this.#prevenirChef('app', `${nomEtape(etape)} : fusion impossible`, `${enResume(r.texte, 800)}\nRéessaie avec fusionner_etape.`, etape.phaseId)
      }
      if (r.etat === 'fichiers_de_tony') {
        this.#demander('fichiers_de_tony', `La fusion de ${nomEtape(etape)} attend : tu as des changements en cours dans ${r.fichiers.slice(0, 10).join(', ')}`, ['Réessayer', 'Voir les fichiers'], { etapeId })
        return
      }
      const apres = this.#etat.etapes.get(etapeId)!
      if (r.etat === 'conflit') {
        const auteur = this.#etat.fenetres.get(apres.rendu!.fenetreId)
        const fichiers = auteur !== undefined && existsSync(auteur.dossier) ? await this.#o.depot.apporterPrincipale(auteur.dossier) : r.fichiers
        this.#apresRetour(apres, `Conflit avec le travail des autres. ${this.#o.depot.principale} a été apportée dans ton dossier : règle les marques <<<<<<< dans ${fichiers.join(', ')}, garde les deux intentions, puis rendre_etape.`)
        return
      }
      this.#apresRetour(apres, `${r.etat === 'delai' ? 'Les tests ont dépassé 10 minutes' : 'Les tests échouent une fois ton travail réuni avec celui des autres'}. Corrige, puis rendre_etape. Fin de la sortie :\n${r.sortie.slice(-3000)}`)
      return
    }
    const etape = this.#etat.etapes.get(etapeId)!
    this.#prevenirChef('app', `${nomEtape(etape)} : fusion à refaire`, `${this.#o.depot.principale} change sans arrêt. Réessaie dans un moment.`, etape.phaseId)
  }

  /** L'étape repart chez son auteur, sauf au troisième retour : quelqu'un doit décider. */
  #apresRetour(etape: Etape, texte: string): void {
    const corriger = (): void => this.#renvoyerAuteur(etape, `${nomEtape(etape)} à corriger`, texte)
    if (this.#o.accord() === 'jamais') return this.#plafondRefus(etape, texte, corriger)
    if (etape.retours < RETOURS_MAX) return corriger()
    this.#demander('trois_retours', `${nomEtape(etape)} revient pour la ${etape.retours}e fois.\n${texte}`, ['Relancer', 'Changer d’agent', 'Retirer'], { etapeId: etape.id })
  }

  /** Full auto : trop de refus, une autre IA reprend. Elle échoue aussi : l'étape est mal découpée, le chef la refait. */
  #plafondRefus(etape: Etape, texte: string, corriger: () => void): void {
    const max = Math.max(1, Number(this.#o.journal.reglage('refus_max')) || REFUS_MAX)
    const refus = this.#refusParIa(etape.id)
    const auteur = etape.rendu === null ? undefined : this.#etat.fenetres.get(etape.rendu.fenetreId)
    if (auteur === undefined || (refus.at(-1)?.n ?? 0) < max) return corriger()
    const essayees = new Set(refus.map((r) => r.ia))
    // Deux IA suffisent à montrer que le problème n'est pas l'agent.
    const autre = essayees.size >= 2 ? undefined : this.#autreIa('realisation', etape.id, essayees)
    if (autre !== undefined) return this.#suivre(this.#basculer(auteur, autre, `${refus.at(-1)!.n} refus sur ${nomEtape(etape)}`))
    const noms = [...essayees].join(' puis ')
    this.#prevenirChef('app', `${nomEtape(etape)} à redécouper`, `${noms} : ${max} refus chacune. Ce n'est plus l'agent, c'est l'étape. Retire-la avec modifier_etape, puis recrée-la en morceaux plus petits, avec une règle claire pour ce qui bloque. Ne la relance pas telle quelle.\n${texte}`, etape.phaseId)
  }

  /** Les refus de cette étape, IA par IA, dans l'ordre. Un conflit n'est la faute de personne : il ne compte pas. */
  #refusParIa(etapeId: string): { ia: string; n: number }[] {
    const series: { ia: string; n: number }[] = []
    for (const e of this.#o.journal.lire(this.projetId)) {
      if (e.etapeId !== etapeId) continue
      if (e.type === 'fenetre.ouverte' && e.role === 'realisation' && series.at(-1)?.ia !== e.ia) series.push({ ia: e.ia!, n: 0 })
      else if (e.type === 'fusion.annulee') series.length = 0
      else if (series.length > 0 && ((e.type === 'controle.rendu' && !e.donnees.conforme) || (e.type === 'fusion.arretee' && (e.donnees.cause === 'tests' || e.donnees.cause === 'delai')))) series.at(-1)!.n++
    }
    return series
  }

  #renvoyerAuteur(etape: Etape, sujet: string, texte: string): void {
    const auteur = etape.rendu === null ? undefined : this.#etat.fenetres.get(etape.rendu.fenetreId)
    if (auteur?.ouverte) return this.#prevenir([{ de: 'app', vers: auteur.id, sujet, texte, phaseId: etape.phaseId }])
    this.#prevenirChef('app', sujet, `L'auteur n'est plus là. Rouvre une fenêtre sur ${nomEtape(etape)} : le suivant continuera dans le même dossier.\n${texte}`, etape.phaseId)
  }

  async #changerAgent(etape: Etape): Promise<void> {
    const auteur = this.#fenetresDe(etape.id).find((f) => f.role === 'realisation')
    if (auteur !== undefined) await this.#fermerFenetre(auteur, 'toi')
    this.#prevenirChef('app', `${nomEtape(etape)} : change d'agent`, `L’utilisateur veut un autre agent sur ${nomEtape(etape)}. Rouvre-la avec ouvrir_fenetre, de préférence avec une autre IA. ${this.#motifRenvoi(etape)}`)
  }

  #motifRenvoi(etape: Etape): string {
    if (etape.verdict?.conforme === false) return `Corrections demandées :\n- ${etape.verdict.corrections.join('\n- ')}`
    if (etape.renvoi === 'conflit') return 'Il reste un conflit à régler : cherche les marques <<<<<<<.'
    if (etape.renvoi !== null) return 'Les tests ne passent pas une fois ce travail réuni avec celui des autres.'
    return ''
  }

  /** Étape finie : ferme ses fenêtres, puis retire leurs dossiers. */
  async #ranger(etapeId: string): Promise<void> {
    this.#demanderFeuxVerts()
    const fenetres = [...this.#etat.fenetres.values()].filter((x) => x.etapeId === etapeId)
    // Un remplaçant continue dans le dossier de l'ancien : tous partent avant qu'on y touche.
    await Promise.all(fenetres.filter((f) => f.ouverte).map((f) => this.#fermerFenetre(f, 'finie')))
    await this.#retirerDossiers(etapeId)
  }

  async #retirerDossiers(etapeId: string, archiver = false): Promise<void> {
    const vus = new Set<string>()
    for (const f of [...this.#etat.fenetres.values()].filter((x) => x.etapeId === etapeId)) {
      if (vus.has(f.dossier) || !existsSync(f.dossier)) continue
      vus.add(f.dossier)
      const retire = await this.#seul('dossiers', () => this.#o.depot.retirer(f.dossier, archiver && f.role === 'realisation')).catch((e: unknown) => (this.#o.surErreur?.(e), false))
      if (retire) this.#noter('dossier.ferme', 'app', { dossier: f.dossier }, this.#de(f))
      else if (f.role === 'realisation') this.#noter('erreur', 'app', { texte: `Dossier gardé : ${f.dossier}` }, { ...this.#de(f), resume: `Dossier de ${f.nom} gardé : il contient du travail non fusionné, ou il est encore utilisé` })
    }
  }

  // ---------- Au démarrage, puis chaque minute ----------

  /** Finit ce qu'une coupure a laissé en plan. */
  async reprendre(): Promise<void> {
    for (const op of [...this.#etat.operations.values()].sort((a, b) => a.seq - b.seq)) {
      // Un rendu qui attend une réponse de l’utilisateur n'est pas en panne.
      if (op.nature === 'rendu' && ![...this.#etat.demandes.values()].some((d) => d.etapeId === op.etapeId && (d.genre === 'fichier_suspect' || d.genre === 'fichier_illisible'))) {
        await this.#seul(`etape:${op.etapeId}`, () => this.#finirRendu(op.etapeId, op.id, 'demander')).catch((e: unknown) => this.#o.surErreur?.(e))
      }
      if (op.nature === 'fusion') await this.#seul('fusion', () => this.#pendant(() => this.#fusionner(op.etapeId, op.id))).catch((e: unknown) => this.#o.surErreur?.(e))
    }
    for (const e of this.#etat.etapes.values()) if (e.terminee) await this.#ranger(e.id)
  }

  /** À appeler régulièrement. Un projet arrêté est relancé, puis signalé. */
  surveiller(): void {
    if (this.#arretee || this.#etat.projet === null) return
    const maintenant = this.#maintenant()
    this.#demanderFeuxVerts()
    for (const f of fenetresOuvertes(this.#etat)) {
      if (f.derniereFin === 'quota' && f.jusqua !== null && f.jusqua <= maintenant && f.tour === null) {
        if (this.#o.journal.messagesNonLus(f.id).length > 0) this.#o.lanceur.reveiller(f.id)
        else this.#prevenir([{ de: 'app', vers: f.id, sujet: 'Quota de nouveau disponible', texte: 'Continue là où tu en étais.' }])
      }
    }
    // Un agent muet, ou interrompu par l’utilisateur, ne lira pas ses messages de lui-même.
    const attente = fenetresOuvertes(this.#etat).some((f) => !f.muette && f.derniereFin !== 'echap' && f.derniereFin !== 'quota' && this.#o.journal.messagesNonLus(f.id).length > 0)
    const causes = this.occupee ? null : blocage(this.#etat, maintenant, attente)
    if (causes === null) {
      this.#bloqueDepuis = null
      return
    }
    this.#bloqueDepuis ??= maintenant
    if (maintenant - this.#bloqueDepuis < BLOCAGE_MS) return
    this.#bloqueDepuis = null
    this.#relances++
    // D'abord ceux à qui c'est de jouer : un agent endormi sans avoir rendu ni donné son verdict.
    const endormis = fenetresOuvertes(this.#etat).filter((f) => {
      const etape = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
      return etape !== undefined && !etape.terminee && !etape.retiree && doitAgir(f, etape)
    })
    const texte = [...causes, ...endormis.map((f) => `${f.nom} est au repos sans avoir ${f.role === 'controle' ? 'donné son verdict' : 'rendu'} : écris-lui, ou fermer_fenetre pour le remplacer`)].map((c) => `- ${c}`).join('\n')
    const chef = this.#chef()
    if (this.#relances <= 2 && endormis.length > 0) {
      this.#prevenir(endormis.map((f) => ({ de: 'app', vers: f.id, sujet: 'On t’attend', texte: `${this.#nomEtapeDe(f)} attend ${f.role === 'controle' ? 'ton verdict : controler_etape' : 'ton travail : termine, puis rendre_etape'}. Si quelque chose te bloque, écris au chef.` })))
      if (this.#relances === 1) return
    }
    if (this.#relances <= 2 && chef !== undefined && !(this.#relances === 2 && endormis.length === 0)) return this.#prevenir([{ de: 'app', vers: chef.id, sujet: 'Le projet est à l’arrêt', texte: `Plus personne n'avance :\n${texte}\nFais le nécessaire maintenant.` }])
    if (this.#o.accord() === 'jamais' && this.#peutRelancerChef()) return this.#relancerChef('app', texte)
    this.#demander('projet_arrete', `Projet arrêté :\n${texte}`, ['Reprendre'], {})
  }

  // ---------- Le chef ----------

  #ouvrirChef(iaId: string, texte: string): void {
    const ia = this.#ia(iaId) ?? this.#o.ias()[0]
    if (ia === undefined) throw new Error('Aucune IA réglée')
    const p = this.#etat.projet!
    this.#ouvrir({ fenetreId: randomUUID(), nom: '@chef', ia, role: 'chef', dossier: p.dossier, texte: consigneChef({ projet: p.nom, ias: this.#o.ias(), fullAuto: this.#o.accord() === 'jamais', texte }) })
  }

  #chefArrete(): void {
    if (![...this.#etat.etapes.values()].some((e) => !e.terminee && !e.retiree) && this.#dernierChef()?.derniereFin === 'normale') return // il avait fini
    if (this.#o.accord() === 'jamais' && this.#peutRelancerChef()) return this.#relancerChef('app')
    this.#demander('chef_arrete', 'Le chef s’est arrêté : plus personne ne distribue le travail.', ['Reprendre', 'Confier à une autre IA'], {})
  }

  #peutRelancerChef(): boolean {
    const depuis = this.#maintenant() - FENETRE_REPRISES_MS
    this.#reprisesChef = this.#reprisesChef.filter((a) => a > depuis)
    return this.#reprisesChef.length < REPRISES_CHEF_MAX
  }

  #relancerChef(par: 'toi' | 'app', causes = ''): void {
    const consigne = `Reprends le projet : lire_projet, puis lire_messages, et fais avancer ce qui attend.${causes ? `\n${causes}` : ''}`
    const ouvert = this.#chef()
    this.#reprisesChef.push(this.#maintenant())
    if (ouvert !== undefined) return this.#prevenir([{ de: par, vers: ouvert.id, sujet: 'Reprends le projet', texte: consigne }])
    const f = this.#dernierChef()
    const ia = f && this.#ia(f.ia)
    if (f === undefined || ia === undefined) return this.#ouvrirChef(this.#etat.projet!.chef, consigne)
    this.#noter('reprise', par, {}, this.#de(f))
    this.#lancer(f, ia, consigne)
  }

  /** « Confier à une autre IA » : un nouveau chef, qui hérite des messages de l'ancien. */
  #remplacerChef(): void {
    const ancien = this.#dernierChef()
    const ias = this.#o.ias()
    const autre = ias.find((i) => i.id !== ancien?.ia) ?? ias[0]
    if (autre === undefined) return
    this.#ouvrirChef(autre.id, this.#suiteDuChef('il s’est arrêté'))
    const nouveau = this.#chef()
    if (ancien !== undefined && nouveau !== undefined) this.#o.journal.transferer(ancien.id, nouveau.id)
  }

  // ---------- Oublis ----------

  /** Un agent finit son tour sans rendre : un rappel, puis l'app rend pour lui ou prévient le chef. */
  #verifierOubli(f: FenetreConnue, dernierTexte: string | null): void {
    if (f.role === 'chef' || f.etapeId === null) return
    const etape = this.#etat.etapes.get(f.etapeId)
    if (etape === undefined || etape.terminee || etape.retiree) return
    const attend = this.#ontEcrit.has(f.id) || this.#o.journal.messagesNonLus(f.id).length > 0 || this.#operation(etape.id, 'rendu') !== undefined || [...this.#etat.demandes.values()].some((d) => d.etapeId === etape.id || d.fenetreId === f.id)
    if (!doitAgir(f, etape) || attend) return
    const n = (this.#oublis.get(f.id) ?? 0) + 1
    this.#oublis.set(f.id, n)
    const outil = f.role === 'controle' ? 'controler_etape' : 'rendre_etape'
    if (n === 1) return this.#prevenir([{ de: 'app', vers: f.id, sujet: 'Tu as fini sans rendre', texte: `Ton étape ${nomEtape(etape)} attend ${outil}. Si tu as fini, appelle-le. Sinon, continue. Si quelque chose te bloque, écris au chef.` }])
    this.#oublis.delete(f.id)
    this.#suivre(this.#rendreAlaPlace(f, etape, dernierTexte))
  }

  async #rendreAlaPlace(f: FenetreConnue, etape: Etape, dernierTexte: string | null): Promise<void> {
    if (f.role === 'realisation') {
      const rendu = await this.#seul(`etape:${etape.id}`, async () => {
        const examen = await this.#o.depot.examiner(f.dossier)
        if (examen.modifies.length === 0 || examen.conflits.length > 0) return false
        const operation = `rendu:${randomUUID()}`
        if (this.#operation(etape.id, 'fusion') !== undefined || this.#etat.etapes.get(etape.id)?.terminee) return true
        this.#ecrire([this.#fait('rendu.prevu', 'app', { operation }, { ...this.#de(f), id: operation, resume: dernierTexte?.trim() || `${f.nom} a fini sans résumé` })])
        return (await this.#finirRendu(etape.id, operation, 'demander')).refus !== true
      })
      if (rendu) return
    }
    this.#prevenirChef('app', `${f.nom} n'a pas rendu ${nomEtape(etape)}`, `${f.nom} a fini deux fois sans ${f.role === 'controle' ? 'donner de verdict' : 'rendre'}. Son dernier message : ${enResume(dernierTexte ?? '(vide)', 600)}\nÉcris-lui, ou confie l'étape à un autre.`, etape.phaseId)
  }

  // ---------- Petites aides ----------

  #recevoir(e: Evenement): void {
    this.#etat = appliquer(this.#etat, e)
    // Du vrai travail : les compteurs d'arrêt et de bavardage repartent de zéro.
    if (['fenetre.ouverte', 'etape.rendue', 'controle.rendu', 'travail.fusionne', 'etape.retiree'].includes(e.type)) {
      this.#relances = 0
      this.#bloqueDepuis = null
      this.#bavardages.clear()
    }
    // Demandes fermées par autre chose qu'une réponse : l'outil ne doit pas attendre pour rien.
    for (const [id, repondre] of this.#accords) {
      if (this.#etat.demandes.has(id) || e.type === 'demande.repondue') continue
      this.#accords.delete(id)
      repondre('laisser')
    }
  }

  #ouvrir(o: { fenetreId: string; nom: string; ia: ConfigIa; role: Role; dossier: string; etape?: Etape; texte: string; branche?: string; skills?: readonly string[] }): void {
    if (this.#arretee) return
    const r = { fenetreId: o.fenetreId, ...(o.etape ? { etapeId: o.etape.id, phaseId: o.etape.phaseId } : {}), ia: o.ia.id, role: o.role }
    this.#ecrire([
      ...(o.branche ? [this.#fait('dossier.ouvert', 'app', { branche: o.branche, dossier: o.dossier }, r)] : []),
      this.#fait('fenetre.ouverte', o.nom, { dossier: o.dossier, outil: o.ia.outil, ...(o.ia.service ? { modele: o.ia.service.modele } : {}), ...(o.skills && o.skills.length > 0 ? { skills: [...o.skills] } : {}) }, { ...r, resume: `${o.nom} (${o.ia.nom}) ouvert` }),
    ], [
      // Sa consigne est gardée : coupé avant son premier signe, il n'a pas de conversation à reprendre.
      { id: `consigne:${o.fenetreId}`, projetId: this.projetId, phaseId: o.etape?.phaseId, de: 'app', vers: `consigne:${o.fenetreId}`, sujet: 'Consigne', texte: o.texte, a: this.#maintenant() },
    ])
    this.#o.lanceur.lancer({ fenetreId: o.fenetreId, nom: o.nom, ia: o.ia, role: o.role, dossier: o.dossier, consigne: o.texte })
  }

  #lancer(f: FenetreConnue, ia: ConfigIa, consigne: string): void {
    if (this.#arretee) return
    // Coupé avant d'avoir rien fait : sa conversation ne contient peut-être pas sa consigne. On la redonne en entier.
    const premiere = this.#o.journal.messagesNonLus(`consigne:${f.id}`)[0]?.texte
    if (premiere !== undefined) consigne = f.role === 'chef' ? premiere : `${premiere}\n\nTu as été interrompu : regarde d’abord ce qui est déjà fait dans ce dossier.`
    this.#o.lanceur.lancer({ fenetreId: f.id, nom: f.nom, ia, role: f.role, dossier: f.dossier, consigne, ...(f.session === null || premiere !== undefined ? {} : { reprise: f.session, arreteeA: f.dernierSigne }) })
  }

  /** L'agent a agi : sa consigne est bien dans sa conversation. */
  #consigneComprise(fenetreId: string): void {
    if (this.#comprises.has(fenetreId)) return
    this.#comprises.add(fenetreId)
    this.#o.journal.marquerLus([`consigne:${fenetreId}`], this.#maintenant())
  }

  async #fermerFenetre(f: FenetreConnue, raison: 'finie' | 'toi' | 'app', resume?: string): Promise<void> {
    this.#enFermeture.add(f.id)
    try {
      await this.#o.lanceur.fermer(f.id)
      if (this.#etat.fenetres.get(f.id)?.ouverte) this.#noter('fenetre.fermee', raison === 'toi' ? 'toi' : 'app', { raison }, { ...this.#de(f), resume: resume ?? `${f.nom} fermé` })
    } finally {
      this.#enFermeture.delete(f.id)
    }
  }

  #prevenirChef(de: 'app' | 'toi', sujet: string, texte: string, phaseId?: string): void {
    this.#prevenir([{ de, vers: this.#chef()?.id ?? '', sujet, texte, ...(phaseId ? { phaseId } : {}) }])
  }

  /** Les messages partent avec les faits qui les annoncent, puis on réveille. Sans destinataire présent : le chef, ou le dernier chef connu. */
  #prevenir(envois: readonly Envoi[], faits: readonly NouvelEvenement[] = []): void {
    const a = this.#maintenant()
    const messages: Message[] = []
    const annonces: NouvelEvenement[] = []
    for (const e of envois) {
      const cible = this.#etat.fenetres.get(e.vers)
      const vers = cible?.ouverte ? cible : (this.#chef() ?? this.#dernierChef())
      if (vers === undefined) continue
      const id = randomUUID()
      const de = typeof e.de === 'string' ? e.de : e.de.id
      const phaseId = e.phaseId ?? (vers.etapeId === null ? undefined : this.#etat.etapes.get(vers.etapeId)?.phaseId)
      messages.push({ id, projetId: this.projetId, phaseId, de, vers: vers.id, sujet: e.sujet, texte: e.texte, a })
      annonces.push(this.#fait('message.envoye', typeof e.de === 'string' ? e.de : e.de.nom, { messageId: id, vers: vers.id, sujet: e.sujet }, { ...(typeof e.de === 'string' ? {} : { ...this.#de(e.de), source: 'declare' as const }), ...(phaseId ? { phaseId } : {}), resume: `→ ${vers.nom} : ${enResume(e.sujet)}` }))
    }
    this.#ecrire([...faits, ...annonces], messages)
    for (const m of messages) this.#o.lanceur.reveiller(m.vers)
  }

  #demander(genre: Donnees<'demande.ouverte'>['genre'], texte: string, choix: string[], r: { etapeId?: string | undefined; fenetreId?: string | undefined }, par?: FenetreConnue): void {
    // Une seule demande du même genre pour la même étape.
    if (genre !== 'question' && [...this.#etat.demandes.values()].some((d) => d.genre === genre && d.etapeId === (r.etapeId ?? null))) return
    this.#noter('demande.ouverte', par?.nom ?? 'app', { demandeId: randomUUID(), genre, texte, choix }, { ...(par ? { ...this.#de(par), source: 'declare' as const } : {}), ...r, resume: texte })
  }

  #fait<T extends TypeEvenement>(type: T, acteur: string, donnees: Donnees<T>, r: Faits = {}): NouvelEvenement {
    const net = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))
    return { id: randomUUID(), a: this.#maintenant(), projetId: this.projetId, type, acteur, donnees, ...net, source: r.source ?? (acteur === 'toi' ? 'toi' : 'constate') } as unknown as NouvelEvenement
  }
  #ecrire(faits: readonly NouvelEvenement[], messages: readonly Message[] = []): void {
    this.#o.journal.ajouter(faits, messages)
  }
  #noter<T extends TypeEvenement>(type: T, acteur: string, donnees: Donnees<T>, r: Faits = {}): void {
    this.#ecrire([this.#fait(type, acteur, donnees, r)])
  }
  #de(f: FenetreConnue): Faits {
    return { fenetreId: f.id, etapeId: f.etapeId ?? undefined, phaseId: f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)?.phaseId, ia: f.ia, role: f.role }
  }
  #maintenant(): number {
    return (this.#o.maintenant ?? Date.now)()
  }

  /** Une chose à la fois pour une même clé, dans l'ordre des demandes. */
  #seul<T>(cle: string, travail: () => Promise<T>): Promise<T> {
    const suite = (this.#verrous.get(cle) ?? Promise.resolve()).then(travail, travail)
    this.#verrous.set(cle, suite)
    void suite.then(() => {}, () => {}).then(() => {
      if (this.#verrous.get(cle) === suite) this.#verrous.delete(cle)
    })
    return suite
  }
  async #pendant<T>(travail: () => Promise<T>): Promise<T> {
    this.#enCours++
    try {
      return await travail()
    } finally {
      this.#enCours--
    }
  }
  /** Travail lancé sans qu'un agent attende la réponse. Une erreur ne disparaît jamais. */
  #suivre(travail: Promise<unknown>): void {
    travail.catch((e: unknown) => {
      this.#o.surErreur?.(e)
      if (!this.#arretee) this.#noter('erreur', 'app', { texte: String((e as Error).stack ?? e) }, { resume: enResume((e as Error).message) })
    })
  }

  #chef(): FenetreConnue | undefined {
    return fenetresOuvertes(this.#etat).findLast((f) => f.role === 'chef')
  }
  #dernierChef(): FenetreConnue | undefined {
    return [...this.#etat.fenetres.values()].filter((f) => f.role === 'chef').sort((a, b) => a.seq - b.seq).at(-1)
  }
  #presente(nom: string): FenetreConnue | undefined {
    return fenetresOuvertes(this.#etat).find((f) => memeTexte(f.nom.slice(1), nom.replace(/^@/, '')))
  }
  #ia(id: string): ConfigIa | undefined {
    return this.#o.ias().find((i) => i.id === id)
  }
  #fenetresDe(etapeId: string): FenetreConnue[] {
    return fenetresOuvertes(this.#etat).filter((f) => f.etapeId === etapeId)
  }
  #nomsPris(): Set<string> {
    return new Set([...this.#nomsReserves, ...[...this.#etat.fenetres.values()].map((f) => f.nom)])
  }
  #nomDe(id: string): string {
    return id === 'app' ? 'TDeck' : id === 'toi' ? 'Utilisateur' : (this.#etat.fenetres.get(id)?.nom ?? id)
  }
  #nomEtapeDe(f: FenetreConnue): string {
    const e = f.etapeId === null ? undefined : this.#etat.etapes.get(f.etapeId)
    return e === undefined ? 'son travail' : nomEtape(e)
  }
  #operation(etapeId: string, nature: 'rendu' | 'fusion'): string | undefined {
    return [...this.#etat.operations.values()].find((o) => o.etapeId === etapeId && o.nature === nature)?.id
  }
  #resumeDuRendu(etape: Etape): string {
    return this.#o.journal.historique(this.#etat, this.projetId, etape.id).find((e) => e.type === 'etape.rendue')?.resume ?? ''
  }

  #etape(ref: string): Etape | undefined {
    const toutes = [...this.#etat.etapes.values()]
    return this.#etat.etapes.get(ref) ?? toutes.find((e) => e.code !== '' && memeTexte(e.code, ref)) ?? seule(toutes.filter((e) => memeTexte(e.titre, ref)))
  }
  #etapes(refs: readonly string[]): { ids: string[] } | { inconnue: string } {
    const ids: string[] = []
    for (const r of refs) {
      const e = this.#etape(r)
      if (e === undefined) return { inconnue: r }
      if (!ids.includes(e.id)) ids.push(e.id)
    }
    return { ids }
  }
  #phaseCourante(): string | undefined {
    return [...this.#etat.phases.values()].findLast((p) => !p.terminee)?.id
  }
  #phase(ref?: string) {
    const toutes = [...this.#etat.phases.values()]
    if (ref === undefined) return toutes.findLast((p) => !p.terminee)
    return toutes.find((p) => memeTexte(p.nom, ref)) ?? seule(toutes.filter((p) => p.nom.toLowerCase().startsWith(ref.trim().toLowerCase())))
  }
  #creerPhase(nom: string, par: FenetreConnue | 'toi'): string {
    const phaseId = randomUUID()
    if (par === 'toi') this.#noter('phase.creee', 'toi', { nom }, { phaseId, resume: nom })
    else this.#noter('phase.creee', par.nom, { nom }, { ...this.#de(par), phaseId, source: 'declare', resume: nom })
    return phaseId
  }
  /** « P9 Mise en ligne » donne P9-1, P9-2… Sinon le rang de la phase. */
  #nouveauCode(phaseId: string): string {
    const phases = [...this.#etat.phases.keys()]
    const debut = /^([\p{L}\d]{1,4})\s/u.exec(this.#etat.phases.get(phaseId)?.nom ?? '')?.[1]
    const prefixe = debut !== undefined && /\d/.test(debut) ? debut : `P${phases.indexOf(phaseId) + 1}`
    for (let n = [...this.#etat.etapes.values()].filter((e) => e.phaseId === phaseId).length + 1; ; n++) {
      if (this.#etape(`${prefixe}-${n}`) === undefined) return `${prefixe}-${n}`
    }
  }
  /** Relier `etapeId` après `apres` créerait-il une boucle ? */
  #boucle(etapeId: string, apres: readonly string[]): boolean {
    const vues = new Set<string>()
    const pile = [...apres]
    for (let x = pile.pop(); x !== undefined; x = pile.pop()) {
      if (x === etapeId) return true
      if (vues.has(x)) continue
      vues.add(x)
      pile.push(...(this.#etat.etapes.get(x)?.apres ?? []))
    }
    return false
  }
  #brancheDe(etapeId: string): string {
    const f = new Set([...this.#etat.fenetres.values()].filter((x) => x.etapeId === etapeId).map((x) => x.id))
    const e = this.#o.journal.lire(this.projetId).findLast((x) => x.type === 'dossier.ouvert' && f.has(x.fenetreId!))
    return e?.type === 'dossier.ouvert' && e.donnees.branche ? ` ${e.donnees.branche}` : ''
  }
  #dependantes(etapeId: string): string {
    const d = [...this.#etat.etapes.values()].filter((e) => !e.terminee && !e.retiree && e.apres.includes(etapeId))
    return d.length === 0 ? '' : ` À relier avec modifier_etape : ${d.map(nomEtape).join(', ')}.`
  }
  /** Ce que le chef doit savoir après une fusion. `null` : rien à faire pour lui, on ne le réveille pas. */
  #suiteApres(etapeId: string): string | null {
    const remarques = this.#etat.etapes.get(etapeId)?.verdict?.corrections ?? []
    const autres = [...this.#etat.etapes.values()].filter((e) => e.id !== etapeId && !e.terminee && !e.retiree)
    const libres = autres.filter((e) => e.rendu === null && this.#fenetresDe(e.id).length === 0 && e.apres.every((x) => this.#etat.etapes.get(x)?.terminee))
    const avance = autres.some((e) => this.#fenetresDe(e.id).length > 0)
    if (remarques.length === 0 && libres.length === 0 && avance) return null
    return `${remarques.length > 0 ? `\nRemarques du contrôle :\n- ${remarques.join('\n- ')}` : ''}${libres.length > 0 ? `\nPrêtes maintenant : ${libres.map(nomEtape).join(', ')}.` : ''}${autres.length === 0 ? '\nToutes les étapes sont finies : terminer_phase, puis un court bilan.' : ''}`
  }
  /** Étapes devenues prêtes grâce à celles qui viennent de finir. */
  #pretes(finies: readonly string[]): string {
    const p = [...this.#etat.etapes.values()].filter((e) => e.apres.some((x) => finies.includes(x)) && !e.terminee && !e.retiree && e.apres.every((x) => finies.includes(x) || this.#etat.etapes.get(x)?.terminee) && this.#fenetresDe(e.id).length === 0)
    return p.length === 0 ? '' : `\nPrêtes maintenant : ${p.map(nomEtape).join(', ')}.`
  }
  #memeZone(etape: Etape): string[] {
    return [...this.#etat.etapes.values()].flatMap((e) => {
      if (e.id === etape.id || e.terminee || e.retiree || this.#fenetresDe(e.id).length === 0) return []
      const z = zonesCommunes(etape.zone, e.zone)
      return z.length === 0 ? [] : [`${nomEtape(e)} est en cours sur la même zone (${z.slice(0, 5).join(', ')})`]
    })
  }

  #regles(): string[] {
    return JSON.parse(this.#o.journal.reglage(`accords:${this.projetId}`) ?? '[]') as string[]
  }
  #retenirRegle(demandeId: string): void {
    const regle = demandeId.split(':').at(-1)!
    this.#o.journal.regler(`accords:${this.projetId}`, JSON.stringify([...new Set([...this.#regles(), regle])]))
  }

  #resumer(f: FenetreConnue | null): string {
    const e = this.#etat
    const lignes = [`Projet « ${e.projet!.nom} », branche ${this.#o.depot.principale}. IA disponibles : ${this.#o.ias().map((i) => i.id).join(', ')}.`]
    const conseil = this.#o.conseil?.()
    if (conseil) lignes.push(conseil)
    const phases = [...e.phases.values()]
    for (const p of phases) {
      const etapes = [...e.etapes.values()].filter((x) => x.phaseId === p.id && !x.retiree)
      if (p.terminee) {
        lignes.push(`\n${p.nom} : terminée, ${etapes.length} étape(s)`)
        continue
      }
      lignes.push(`\n${p.nom}`)
      for (const x of etapes) {
        const qui = this.#fenetresDe(x.id).map((w) => `${w.nom} (${w.ia}, ${w.role === 'controle' ? 'contrôle' : 'réalise'})`).join(', ')
        const apres = x.apres.map((d) => e.etapes.get(d)?.code || e.etapes.get(d)?.titre).join(', ')
        lignes.push(`- ${nomEtape(x)} : ${this.#direEtat(x)}${qui ? ` ; ${qui}` : ''}${apres && !x.terminee ? ` ; après ${apres}` : ''}${x.zone.length > 0 && !x.terminee ? ` ; zone ${x.zone.join(', ')}` : ''}`)
      }
    }
    if (phases.length === 0) lignes.push('\nAucune phase : commence par creer_phase.')
    if (e.demandes.size > 0) lignes.push(`\nEn attente de l’utilisateur : ${[...e.demandes.values()].map((d) => enResume(d.texte, 120)).join(' ; ')}`)
    const non_lus = f === null ? 0 : this.#o.journal.messagesNonLus(f.id).length
    if (non_lus > 0) lignes.push(`\nTu as ${non_lus} message(s) : lire_messages.`)
    return lignes.join('\n')
  }

  #direEtat(x: Etape): string {
    if (this.#operation(x.id, 'fusion') !== undefined || this.#aFusionner.has(x.id)) return 'fusion en cours, résultat par message'
    if (this.#operation(x.id, 'rendu') !== undefined) return 'rendu en cours'
    const s = etatEtape(this.#etat, x.id)!
    if (s.nom === 'interrompu' || s.nom === 'echoue') {
      const quoi = s.nom === 'echoue' ? 'erreur de l’outil' : 'agent arrêté'
      return attendControle(x) ? `rendue, ${quoi} pendant le contrôle, à faire contrôler` : `interrompue (${quoi}), à rouvrir`
    }
    if (s.nom === 'a_venir') return s.cause?.type === 'prete' ? (x.feuVert ? 'prête à lancer' : 'attend le feu vert de l’utilisateur') : s.cause?.type === 'bloquee_par' ? 'dépend d’une étape retirée, à relier' : 'à venir'
    if (s.nom === 'patiente') return { controle: 'rendue, à faire contrôler', correction: 'en correction', fusion: 'conforme, à fusionner', quota: 'quota épuisé', repos: 'agent au repos' }[s.cause?.type as string] ?? 'patiente'
    return { attend_toi: 'attend l’utilisateur', travaille: 'en cours', termine: 'terminée', inconnu: 'agent sans réponse', retiree: 'retirée' }[s.nom]
  }
}

/** C'est à cette fenêtre de jouer : une étape à rendre, à corriger ou à contrôler. */
function doitAgir(f: FenetreConnue, etape: Etape): boolean {
  if (f.role === 'controle') return attendControle(etape)
  return etape.rendu?.fenetreId !== f.id || etape.verdict?.conforme === false || etape.renvoi !== null
}

const attendControle = (e: Etape): boolean => e.rendu?.commit != null && e.verdict === null && e.renvoi === null

const memeTexte = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()
const seule = <T>(liste: readonly T[]): T | undefined => (liste.length === 1 ? liste[0] : undefined)
const heure = (a: number): string => new Date(a).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

/** Même outil, même action : c'est ce que retient « Toujours autoriser ». */
function empreinte(outil: string, detail: unknown): string {
  return createHash('sha256').update(`${outil}\n${stable(detail)}`).digest('hex').slice(0, 32)
}
/** Une description change d'une fois à l'autre pour la même commande : elle ne compte pas. */
function stable(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(stable).join()}]`
  if (typeof x !== 'object' || x === null) return JSON.stringify(x) ?? 'null'
  return `{${Object.entries(x).filter(([k]) => !/^(description|justification|toolSummary|toolAction)$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join()}}`
}

/** « Bash : npm test » plutôt qu'un bloc de données. */
export function decrire(outil: string, detail: unknown): string {
  const d = (typeof detail === 'object' && detail !== null ? detail : {}) as Record<string, unknown>
  for (const cle of ['command', 'CommandLine', 'cmd', 'file_path', 'TargetFile', 'AbsolutePath', 'path', 'url', 'Url', 'query']) {
    const v = d[cle]
    if (typeof v === 'string' && v !== '') return `${outil} : ${v}`
    if (Array.isArray(v) && v.length > 0) return `${outil} : ${v.join(' ')}`
  }
  const reste = JSON.stringify(detail) ?? ''
  return reste === '' || reste === '{}' ? outil : `${outil} : ${reste.slice(0, 2000)}`
}
