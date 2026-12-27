/**
 * Les faits que le journal enregistre (§8.1). Un fait ne change jamais ; un état se calcule (etat.ts).
 *
 * Changer un format : ne pas toucher à l'ancien. Augmenter VERSION et ajouter une conversion dans
 * `lire`, appliquée à la lecture. Les lignes déjà écrites restent telles quelles.
 */
import { z } from 'zod'
import { enResume, enTexte, RESUME_MAX } from './textes.ts'

export const VERSION = 1

/** Programmes que TDeck sait lancer. Les IA, elles, sont libres : DeepSeek ou Ollama passent par `claude`. */
export const OUTILS = ['claude', 'codex', 'antigravity'] as const
export const ROLES = ['chef', 'realisation', 'controle'] as const
export const SOURCES = ['constate', 'declare', 'toi'] as const
/** Nom court d'une IA réglée par l'utilisateur : 'claude', 'deepseek', 'ollama-qwen'. */
export type Ia = string
export type Role = (typeof ROLES)[number]
export type Source = (typeof SOURCES)[number]

const id = z.string().min(1).max(200)
const commit = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, 'commit complet attendu')
const court = z.string().transform((t) => enResume(t)).pipe(z.string().min(1))
const long = z.string().max(100_000).transform(enTexte)
const chemin = z.string().min(1).max(1000)
const instant = z.int().nonnegative()
const ia = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)
const rien = z.strictObject({})

export const GENRES_DEMANDE = ['accord', 'question', 'feu_vert', 'trois_retours', 'chef_arrete', 'projet_arrete', 'fichier_suspect', 'fichier_illisible', 'travail_restant', 'fichiers_de_tony', 'approbation'] as const

/** Contenu propre à chaque type, avec les repères obligatoires. */
const TYPES = {
  'projet.cree': { exige: [], donnees: z.strictObject({ nom: court, dossier: chemin, branche: chemin, chef: ia, preparer: chemin.optional(), tester: chemin.optional() }) },
  'consigne.donnee': { exige: [], donnees: z.strictObject({ texte: long }) },

  'phase.creee': { exige: ['phaseId'], donnees: z.strictObject({ nom: court }) },
  'phase.terminee': { exige: ['phaseId'], donnees: rien },

  'etape.creee': {
    exige: ['etapeId', 'phaseId'],
    donnees: z.strictObject({ code: z.string().max(20), titre: court, genre: z.enum(['tache', 'controle', 'decision']), apres: z.array(id).max(200), zone: z.array(chemin).max(200), ia: ia.optional() }),
  },
  'etape.reliee': { exige: ['etapeId'], donnees: z.strictObject({ apres: z.array(id).max(200) }) },
  'etape.renommee': { exige: ['etapeId'], donnees: z.strictObject({ titre: court }) },
  // l'utilisateur a choisi l'IA d'une étape qu'il a ajoutée.
  'etape.confiee': { exige: ['etapeId'], donnees: z.strictObject({ ia }) },
  'etape.retiree': { exige: ['etapeId'], donnees: rien },

  // Une fenêtre du chef n'a pas d'étape. ia et role sont vérifiés dans `valider`.
  'fenetre.ouverte': { exige: ['fenetreId'], donnees: z.strictObject({ dossier: chemin, outil: z.enum(OUTILS), modele: z.string().max(200).optional(), skills: z.array(court).max(3).optional() }) },
  'fenetre.session': { exige: ['fenetreId'], donnees: z.strictObject({ session: id, journal: chemin.optional() }) },
  'fenetre.muette': { exige: ['fenetreId'], donnees: rien },
  'fenetre.fermee': { exige: ['fenetreId'], donnees: z.strictObject({ raison: z.enum(['finie', 'toi', 'morte', 'app']), code: z.int().optional() }) },
  reprise: { exige: ['fenetreId'], donnees: rien },

  'tour.commence': { exige: ['fenetreId'], donnees: rien },
  'tour.fini': { exige: ['fenetreId'], donnees: z.strictObject({ fin: z.enum(['normale', 'erreur', 'quota', 'echap']), jusqua: instant.optional() }) },

  'demande.ouverte': { exige: [], donnees: z.strictObject({ demandeId: id, genre: z.enum(GENRES_DEMANDE), texte: long, choix: z.array(court).min(1).max(6) }) },
  'demande.repondue': { exige: [], donnees: z.strictObject({ demandeId: id, choix: court }) },

  // Le résumé est noté ici : après une coupure, l'app peut finir le rendu sans redemander à l'agent.
  'rendu.prevu': { exige: ['etapeId', 'fenetreId'], donnees: z.strictObject({ operation: id }) },
  'rendu.arrete': { exige: ['etapeId', 'fenetreId'], donnees: z.strictObject({ operation: id, raison: court }) },
  'etape.rendue': {
    exige: ['etapeId', 'fenetreId'],
    donnees: z.strictObject({ operation: id.optional(), commit: commit.nullable(), fichiers: z.array(chemin).max(500), nbFichiers: z.int().nonnegative(), automatique: z.boolean().optional() }),
  },
  // Les corrections restent entières : coupées, l'auteur ne sait plus ce qu'on attend de lui.
  'controle.rendu': { exige: ['etapeId', 'fenetreId'], donnees: z.strictObject({ commit, conforme: z.boolean(), corrections: z.array(long).max(200) }) },

  'fusion.prevue': { exige: ['etapeId'], donnees: z.strictObject({ operation: id, source: commit, base: commit }) },
  'fusion.testee': { exige: ['etapeId'], donnees: z.strictObject({ operation: id, commit, resultat: z.enum(['reussi', 'rate', 'sans_test']) }) },
  'fusion.arretee': { exige: ['etapeId'], donnees: z.strictObject({ operation: id, cause: z.enum(['conflit', 'tests', 'delai', 'main_a_bouge', 'fichiers_de_tony', 'erreur']) }) },
  /** l'utilisateur annule une fusion : `commit` est celui qui défait le travail. L'étape redevient à faire. */
  'fusion.annulee': { exige: ['etapeId'], donnees: z.strictObject({ commit }) },
  'travail.fusionne': { exige: ['etapeId'], donnees: z.strictObject({ operation: id, source: commit, commit }) },

  'dossier.ouvert': { exige: ['fenetreId'], donnees: z.strictObject({ branche: chemin, dossier: chemin }) },
  'dossier.ferme': { exige: ['fenetreId'], donnees: z.strictObject({ dossier: chemin }) },

  'message.envoye': { exige: [], donnees: z.strictObject({ messageId: id, vers: id, sujet: court }) },
  // Jetons d'un tour. `nombre` : les neufs, lus pour la première fois ou écrits. `relus` : ceux relus depuis la mémoire
  // rapide de l'IA, moins chers mais jamais gratuits. `sorties` : la part écrite de `nombre`. `repos` : consommés hors d'un tour.
  'jetons.releves': { exige: ['fenetreId'], donnees: z.strictObject({ nombre: z.int().positive(), relus: z.int().nonnegative().optional(), sorties: z.int().nonnegative().optional(), repos: z.literal(true).optional() }) },
  'quota.releve': { exige: [], donnees: z.strictObject({ fenetre: z.enum(['5h', 'semaine', 'autre']), utilise: z.number().min(0).max(100), jusqua: instant.optional() }) },
  erreur: { exige: [], donnees: z.strictObject({ texte: long }) },
  // Rattache une fenêtre à la bonne étape. L'ancienne erreur reste visible dans le journal.
  correction: { exige: ['fenetreId', 'etapeId'], donnees: rien },
} as const satisfies Record<string, { exige: readonly ('phaseId' | 'etapeId' | 'fenetreId')[]; donnees: z.ZodType }>

export type TypeEvenement = keyof typeof TYPES
export const TYPES_EVENEMENT = Object.keys(TYPES) as TypeEvenement[]
export type Donnees<T extends TypeEvenement> = z.output<(typeof TYPES)[T]['donnees']>

interface Entete {
  /** Unique. Le même fait annoncé deux fois porte le même identifiant et n'est écrit qu'une fois. */
  id: string
  /** Date, en millisecondes. L'ordre, lui, vient de `seq`. */
  a: number
  projetId: string
  phaseId?: string | undefined
  etapeId?: string | undefined
  fenetreId?: string | undefined
  /** 'toi', 'app' ou un agent : '@lynx'. */
  acteur: string
  ia?: Ia | undefined
  role?: Role | undefined
  source: Source
  resume?: string | undefined
}
export type NouvelEvenement<T extends TypeEvenement = TypeEvenement> = { [K in T]: Entete & { type: K; donnees: Donnees<K> } }[T]
export type Evenement<T extends TypeEvenement = TypeEvenement> = NouvelEvenement<T> & { seq: number }

const entete = z.strictObject({
  id,
  a: instant,
  projetId: id,
  phaseId: id.optional(),
  etapeId: id.optional(),
  fenetreId: id.optional(),
  type: z.string(),
  acteur: z.string().regex(/^(toi|app|@[\p{L}\p{N}_-]{1,40})$/u),
  ia: ia.optional(),
  role: z.enum(ROLES).optional(),
  source: z.enum(SOURCES),
  resume: z.string().transform((t) => enResume(t)).optional(),
  donnees: z.unknown(),
})

export class EvenementInvalide extends Error {
  constructor(type: unknown, raison: string) {
    super(`Événement « ${String(type)} » refusé : ${raison}`)
    this.name = 'EvenementInvalide'
  }
}

/** Vérifie, nettoie et rend l'événement prêt à écrire. Lève EvenementInvalide sinon. */
export function valider(brut: unknown): NouvelEvenement {
  const e = entete.safeParse(brut)
  const type = (brut as { type?: unknown } | null)?.type
  if (!e.success) throw new EvenementInvalide(type, z.prettifyError(e.error))
  const v = e.data
  if (!Object.hasOwn(TYPES, v.type)) throw new EvenementInvalide(type, 'type inconnu')
  const regle = TYPES[v.type as TypeEvenement]
  for (const repere of regle.exige) if (v[repere] === undefined) throw new EvenementInvalide(type, `${repere} manque`)
  if (v.type === 'fenetre.ouverte' && (v.ia === undefined || v.role === undefined)) throw new EvenementInvalide(type, 'ia et role manquent')
  // Une déclaration vient d'un agent ; ce qui est à l'utilisateur vient de l'utilisateur. Sinon la preuve ne vaut rien.
  if ((v.source === 'toi') !== (v.acteur === 'toi')) throw new EvenementInvalide(type, 'acteur et source se contredisent')
  if (v.source === 'declare' && !v.acteur.startsWith('@')) throw new EvenementInvalide(type, 'seul un agent déclare')
  const d = regle.donnees.safeParse(v.donnees)
  if (!d.success) throw new EvenementInvalide(type, z.prettifyError(d.error))
  return { ...v, donnees: d.data } as NouvelEvenement
}

/** Relit un événement enregistré, converti au format actuel. `null` : illisible, à compter, pas à deviner. */
export function lire(version: number, brut: unknown): NouvelEvenement | null {
  if (version !== VERSION) return null // première version : aucune conversion à faire
  try {
    return valider(brut)
  } catch {
    return null
  }
}

export { RESUME_MAX }
