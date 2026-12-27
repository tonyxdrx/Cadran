/**
 * Ce que l'écran peut demander à l'app, et ce que l'app lui annonce. Rien d'autre ne passe.
 * Chaque demande est vérifiée à l'arrivée : l'écran n'a accès ni au disque, ni aux outils.
 */
import { z } from 'zod'
import type { Evenement } from './evenements.ts'

const id = z.string().min(1).max(200)
const texte = z.string().max(100_000)
const court = z.string().max(300)

export const DEMANDES = {
  demarrage: z.object({}),
  lireProjet: z.object({ projetId: id }),
  choisirDossier: z.object({}),
  ajouterProjet: z.object({ dossier: z.string().min(1).max(1000), chef: court.optional(), preparer: court.optional(), tester: court.optional(), consigne: texte.optional(), initialiser: z.boolean().optional() }),
  retirerProjet: z.object({ projetId: id }),
  noterVisite: z.object({ projetId: id, seq: z.int().min(0) }),
  /** L'écran écrit le texte, l'utilisateur choisit où le ranger. */
  exporter: z.object({ nom: court.min(1), texte: z.string().min(1).max(50_000_000) }),
  donnerConsigne: z.object({ projetId: id, texte: texte.min(1), ia: court.optional() }),
  repondre: z.object({ projetId: id, demandeId: id, choix: court }),
  laisserAuTerminal: z.object({ projetId: id, demandeId: id }),
  ajouterEtape: z.object({ projetId: id, titre: court.min(1), phaseId: id.optional(), apres: z.array(id).max(200).optional(), genre: z.enum(['tache', 'controle', 'decision']).optional(), ia: court.optional() }),
  renommerEtape: z.object({ projetId: id, etapeId: id, titre: court.min(1) }),
  confierEtape: z.object({ projetId: id, etapeId: id, ia: court }),
  retirerEtape: z.object({ projetId: id, etapeId: id }),
  /** Défait dans la branche principale ce qu'une étape finie y a apporté. */
  annulerFusion: z.object({ projetId: id, etapeId: id }),
  /** Ce qu'une étape change dans les fichiers, finie ou non. */
  voirChangements: z.object({ projetId: id, etapeId: id }),
  reprendreFenetre: z.object({ projetId: id, fenetreId: id }),
  /** Agent qui ne répond plus : même conversation, programme neuf. Le chef n'est pas dérangé. */
  reveillerFenetre: z.object({ projetId: id, fenetreId: id }),
  /** Un nouvel agent, même IA et même consigne, dans le même dossier. */
  remplacerFenetre: z.object({ projetId: id, fenetreId: id }),
  voirDossier: z.object({ projetId: id, etapeId: id.nullable() }),
  lireTerminal: z.object({ fenetreId: id }),
  taper: z.object({ fenetreId: id, touches: texte }),
  envoyer: z.object({ projetId: id, fenetreId: id, texte: texte.min(1) }),
  redimensionner: z.object({ fenetreId: id, colonnes: z.int().min(2).max(1000), lignes: z.int().min(1).max(500) }),
  lancerQuandMeme: z.object({}),
  regler: z.object({ cle: z.enum(['accord', 'apparence', 'verre', 'terminal', 'alerte', 'ias_eteintes', 'preference']), valeur: z.string().max(2000) }),
  ajouterService: z.object({ nom: court.min(1), adresse: z.url().max(300), modele: court.min(1), modeleRapide: court.optional(), cle: z.string().min(1).max(2000) }),
  retirerService: z.object({ id }),
  ouvrirOutil: z.object({ outil: z.enum(['claude', 'codex', 'antigravity']) }),
  releverQuotas: z.object({}),
  jetons: z.object({}),
} as const

export type NomDemande = keyof typeof DEMANDES
export type Arguments<N extends NomDemande> = z.output<(typeof DEMANDES)[N]>

export interface Jauge { readonly utilise: number; readonly fenetre: '5h' | 'semaine' | 'autre'; readonly jusqua: number | null }
export interface EtatIa {
  readonly id: string
  readonly nom: string
  readonly outil: 'claude' | 'codex' | 'antigravity'
  readonly service: boolean
  readonly installe: boolean
  readonly active: boolean
  readonly jauges: readonly Jauge[]
  /** Heure du relevé des jauges. */
  readonly releve: number | null
}
export interface Reglages {
  readonly accord: 'toujours' | 'important' | 'jamais'
  readonly apparence: 'clair' | 'sombre'
  readonly verre: 'discret' | 'normal' | 'fort'
  readonly terminal: 'petit' | 'normal' | 'grand'
  readonly alerte: 'oui' | 'non'
  /** IA vers laquelle partent les prochaines recherches, choisie dans Quotas. */
  readonly preference: string
}
/** `total` : tout ce que l'IA a lu et écrit. `relus` : la part relue dans sa mémoire rapide. `repos` : consommés par des agents qui devaient dormir. */
export interface Jetons { readonly total: number; readonly relus: number; readonly repos: number }

/** Un agent silencieux attend une commande qu'il a lancée : il travaille, il n'attend pas l'utilisateur. */
export const LONGUE_COMMANDE = 'Une longue commande tourne'

export interface Situation {
  readonly projets: readonly string[]
  readonly reglages: Reglages
  readonly ias: readonly EtatIa[]
  readonly enAttente: readonly { readonly fenetreId: string; readonly raison: 'tour' | 'memoire' }[]
  readonly brouillons: readonly string[]
  /** Dernière phrase ou action de chaque agent au travail. */
  readonly activites: readonly (readonly [fenetreId: string, texte: string])[]
  readonly avertissements: readonly string[]
  /** Dernière visite de l'utilisateur dans chaque projet : dernier fait vu, et quand. */
  readonly vus: readonly (readonly [projetId: string, seq: number, a: number])[]
  /** Codex attend encore que l'utilisateur approuve les alertes, une fois pour toutes. */
  readonly codexAttend: boolean
}
/** `numero` : dernier texte déjà compris dans l'image. */
export interface EcranTerminal { readonly contenu: string; readonly numero: number; readonly colonnes: number; readonly lignes: number }
/** `texte` : les différences, au format de Git. `coupe` : il y en a trop pour tout montrer. */
export interface Changements { readonly fichiers: readonly { readonly nom: string; readonly plus: number | null; readonly moins: number | null }[]; readonly texte: string; readonly coupe: boolean }
export type RefusProjet = 'absent' | 'sans_git' | 'sans_commit' | 'pas_racine' | 'sans_branche' | 'sous_modules' | 'deja_ajoute'

/** Réponses. Une demande sans ligne ici ne rend rien. */
export interface Reponses {
  demarrage: Situation
  lireProjet: Evenement[]
  choisirDossier: { dossier: string; examen: 'ok' | RefusProjet } | null
  ajouterProjet: { projetId: string } | { refus: RefusProjet }
  /** Faux si l'utilisateur a annulé. */
  exporter: boolean
  repondre: boolean
  reprendreFenetre: boolean
  lireTerminal: EcranTerminal | null
  ajouterEtape: string
  voirChangements: Changements
  /** Par projet sur 7 jours ; par IA depuis la dernière remise à zéro de chaque quota. */
  jetons: { projets: ({ projetId: string } & Jetons)[]; ias: { ia: string; '5h': Jetons; semaine: Jetons }[] }
}
export type Reponse<N extends NomDemande> = N extends keyof Reponses ? Reponses[N] : void

/** Ce que l'app annonce sans qu'on lui demande. */
export interface Annonces {
  faits: readonly Evenement[]
  texte: { fenetreId: string; texte: string; numero: number }
  situation: Situation
  /** l'utilisateur a cliqué une notification : montrer cette fenêtre. */
  montrer: { projetId: string; fenetreId: string | null; etapeId: string | null }
}

/** Ce que le préchargement expose à l'écran. */
export interface Pont {
  demander: <N extends NomDemande>(nom: N, arguments_: Arguments<N>) => Promise<Reponse<N>>
  ecouter: <N extends keyof Annonces>(nom: N, suite: (valeur: Annonces[N]) => void) => () => void
}
