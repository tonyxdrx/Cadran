/**
 * Calcule l'état d'un projet à partir de ses événements (§7 et §8.4).
 *
 * Une seule fonction décide, `changer`. Elle sert au direct (`appliquer`) et à « Rejouer » (`rejouer`),
 * donc les deux ne peuvent pas diverger. Elle ne lève jamais d'erreur : un fait incohérent est compté
 * dans `anomalies` et n'a pas d'autre effet.
 *
 * Un état rendu n'est jamais modifié ensuite : ce qui n'a pas changé est partagé, le reste est copié.
 */
import type { Donnees, Evenement, Ia, Role } from './evenements.ts'

export interface Etape {
  readonly id: string
  readonly phaseId: string
  readonly code: string
  readonly titre: string
  readonly genre: Donnees<'etape.creee'>['genre']
  readonly apres: readonly string[]
  readonly zone: readonly string[]
  readonly creeePar: string
  /** Une étape ajoutée par l'utilisateur attend qu'il dise « Lancer ». */
  readonly feuVert: boolean
  /** IA voulue par l'utilisateur pour une étape qu'il a ajoutée. */
  readonly ia: Ia | null
  readonly retiree: boolean
  /** Dernier rendu. `commit: null` : rien à fusionner. */
  readonly rendu: { readonly commit: string | null; readonly fenetreId: string; readonly seq: number } | null
  /** Verdict sur le rendu actuel, jamais sur un ancien. */
  readonly verdict: { readonly conforme: boolean; readonly corrections: readonly string[] } | null
  /** Renvoyée par une fusion arrêtée ; effacé au rendu suivant. */
  readonly renvoi: 'conflit' | 'tests' | 'delai' | null
  /** Contrôles négatifs, conflits et tests ratés depuis la dernière décision de l'utilisateur. */
  readonly retours: number
  readonly fusion: { readonly commit: string; readonly seq: number } | null
  readonly terminee: boolean
  /** Terminée sans fichier, commit ni contrôle. */
  readonly sansPreuve: boolean
  /** Dernière annulation : les fenêtres d'avant ne disent plus rien de cette étape. */
  readonly annulee: number
}

export interface FenetreConnue {
  readonly id: string
  readonly nom: string
  readonly ia: Ia
  readonly outil: Donnees<'fenetre.ouverte'>['outil']
  readonly role: Role
  readonly etapeId: string | null
  /** Ordre d'ouverture, reprises comprises. */
  readonly seq: number
  readonly ouverte: boolean
  readonly tour: { readonly depuis: number } | null
  readonly derniereFin: 'normale' | 'erreur' | 'quota' | 'echap' | 'arret' | null
  /** Avec `derniereFin: 'quota'` : reprise possible à cette date. */
  readonly jusqua: number | null
  readonly muette: boolean
  /** Pourquoi elle est fermée. `app` : TDeck s'est arrêté ou l'a fermée. */
  readonly fermee: Donnees<'fenetre.fermee'>['raison'] | null
  readonly session: string | null
  readonly journal: string | null
  readonly dossier: string
  readonly skills: readonly string[]
  readonly dernierSigne: number
}

export interface Demande {
  readonly id: string
  readonly genre: Donnees<'demande.ouverte'>['genre']
  readonly texte: string
  readonly choix: readonly string[]
  readonly etapeId: string | null
  readonly fenetreId: string | null
  readonly seq: number
}

export interface Operation {
  readonly id: string
  readonly nature: 'rendu' | 'fusion'
  readonly etapeId: string
  readonly seq: number
}

export interface EtatProjet {
  readonly seq: number
  readonly projet: Donnees<'projet.cree'> | null
  readonly phases: ReadonlyMap<string, { readonly id: string; readonly nom: string; readonly terminee: boolean }>
  readonly etapes: ReadonlyMap<string, Etape>
  readonly fenetres: ReadonlyMap<string, FenetreConnue>
  /** Demandes encore ouvertes. */
  readonly demandes: ReadonlyMap<string, Demande>
  /** Opérations Git commencées et pas finies : à reprendre au démarrage. */
  readonly operations: ReadonlyMap<string, Operation>
  readonly anomalies: number
}

export const ETAT_VIDE: EtatProjet = {
  seq: 0, projet: null, phases: new Map(), etapes: new Map(), fenetres: new Map(), demandes: new Map(), operations: new Map(), anomalies: 0,
}

export function appliquer(etat: EtatProjet, evenement: Evenement): EtatProjet {
  return rejouer([evenement], etat)
}

/** `depart` n'est pas modifié. */
export function rejouer(evenements: Iterable<Evenement>, depart: EtatProjet = ETAT_VIDE): EtatProjet {
  const b = new Brouillon(depart)
  for (const e of evenements) {
    // Un événement déjà pris en compte est ignoré : l'écran peut en recevoir un deux fois.
    if (e.seq <= b.seq) continue
    b.seq = e.seq
    if (!changer(b, e)) b.anomalies++
  }
  return b.fini()
}

type Tables = Pick<EtatProjet, 'phases' | 'etapes' | 'fenetres' | 'demandes' | 'operations'>
type Valeur<N extends keyof Tables> = Tables[N] extends ReadonlyMap<string, infer V> ? V : never

/** Copie une table au premier changement, puis travaille sur la copie. */
class Brouillon {
  seq: number
  projet: EtatProjet['projet']
  anomalies: number
  readonly #depart: EtatProjet
  readonly #copies = new Map<keyof Tables, Map<string, unknown>>()

  constructor(depart: EtatProjet) {
    this.#depart = depart
    this.seq = depart.seq
    this.projet = depart.projet
    this.anomalies = depart.anomalies
  }

  table<N extends keyof Tables>(nom: N): ReadonlyMap<string, Valeur<N>> {
    return (this.#copies.get(nom) ?? this.#depart[nom]) as ReadonlyMap<string, Valeur<N>>
  }

  mettre<N extends keyof Tables>(nom: N, cle: string, valeur: Valeur<N>): true {
    this.#copie(nom).set(cle, valeur)
    return true
  }

  oter(nom: keyof Tables, cle: string): void {
    if (this.table(nom).has(cle)) this.#copie(nom).delete(cle)
  }

  /** Change une ligne existante. Faux si elle n'existe pas. */
  modifier<N extends keyof Tables>(nom: N, cle: string | undefined, changement: Partial<Valeur<N>>): boolean {
    const ligne = cle === undefined ? undefined : this.table(nom).get(cle)
    return ligne === undefined ? false : this.mettre(nom, cle!, { ...(ligne as object), ...changement } as Valeur<N>)
  }

  fini(): EtatProjet {
    return {
      seq: this.seq, projet: this.projet, anomalies: this.anomalies,
      phases: this.table('phases'), etapes: this.table('etapes'), fenetres: this.table('fenetres'), demandes: this.table('demandes'), operations: this.table('operations'),
    }
  }

  #copie(nom: keyof Tables): Map<string, unknown> {
    let copie = this.#copies.get(nom)
    if (copie === undefined) this.#copies.set(nom, (copie = new Map(this.#depart[nom] as ReadonlyMap<string, unknown>)))
    return copie
  }
}

/** Faux : le fait contredit ce qu'on sait, il est compté comme anomalie. */
function changer(b: Brouillon, e: Evenement): boolean {
  switch (e.type) {
    case 'projet.cree':
      // Une deuxième fois : projet retiré puis remis, avec ses nouveaux réglages.
      b.projet = e.donnees
      return true

    case 'phase.creee':
      if (b.table('phases').has(e.phaseId!)) return false
      return b.mettre('phases', e.phaseId!, { id: e.phaseId!, nom: e.donnees.nom, terminee: false })
    case 'phase.terminee':
      return b.modifier('phases', e.phaseId, { terminee: true })

    case 'etape.creee': {
      if (b.table('etapes').has(e.etapeId!) || !b.table('phases').has(e.phaseId!)) return false
      const { code, titre, genre, apres, zone, ia } = e.donnees
      return b.mettre('etapes', e.etapeId!, {
        id: e.etapeId!, phaseId: e.phaseId!, code, titre, genre, apres, zone, creeePar: e.acteur, feuVert: e.acteur !== 'toi', ia: ia ?? null,
        retiree: false, rendu: null, verdict: null, renvoi: null, retours: 0, fusion: null, terminee: false, sansPreuve: false, annulee: 0,
      })
    }
    case 'etape.reliee':
      return b.modifier('etapes', e.etapeId, { apres: e.donnees.apres })
    case 'etape.renommee':
      return b.modifier('etapes', e.etapeId, { titre: e.donnees.titre })
    case 'etape.confiee':
      return b.modifier('etapes', e.etapeId, { ia: e.donnees.ia })
    case 'etape.retiree': {
      const etape = b.table('etapes').get(e.etapeId!)
      if (etape === undefined || etape.terminee) return false
      for (const d of [...b.table('demandes').values()]) if (d.etapeId === e.etapeId) b.oter('demandes', d.id)
      return b.modifier('etapes', e.etapeId, { retiree: true })
    }

    case 'fenetre.ouverte':
      if (b.table('fenetres').has(e.fenetreId!)) return false
      return b.mettre('fenetres', e.fenetreId!, {
        id: e.fenetreId!, nom: e.acteur, ia: e.ia!, outil: e.donnees.outil, role: e.role!, etapeId: e.etapeId ?? null, seq: e.seq, ouverte: true,
        tour: null, derniereFin: null, jusqua: null, muette: false, fermee: null, session: null, journal: null, dossier: e.donnees.dossier, skills: e.donnees.skills ?? [], dernierSigne: e.a,
      })
    case 'reprise': {
      const f = b.table('fenetres').get(e.fenetreId!)
      if (f === undefined || f.ouverte) return false
      return b.modifier('fenetres', e.fenetreId, { ouverte: true, seq: e.seq, tour: null, derniereFin: null, jusqua: null, muette: false, fermee: null, dernierSigne: e.a })
    }
    case 'fenetre.session':
      return b.modifier('fenetres', e.fenetreId, { session: e.donnees.session, journal: e.donnees.journal ?? null })
    case 'fenetre.muette':
      return ouverte(b, e.fenetreId) && b.modifier('fenetres', e.fenetreId, { muette: true })
    case 'fenetre.fermee': {
      const f = b.table('fenetres').get(e.fenetreId!)
      if (f === undefined || !f.ouverte) return false
      fermerAccords(b, f.id)
      // Fermée en plein tour : le travail a été coupé. Fermée au repos : la dernière fin reste vraie.
      return b.modifier('fenetres', f.id, { ouverte: false, tour: null, muette: false, fermee: e.donnees.raison, derniereFin: f.tour === null ? f.derniereFin : 'arret' })
    }
    case 'correction':
      return b.table('etapes').has(e.etapeId!) && b.modifier('fenetres', e.fenetreId, { etapeId: e.etapeId! })

    case 'tour.commence':
      return ouverte(b, e.fenetreId) && b.modifier('fenetres', e.fenetreId, { tour: { depuis: e.a }, derniereFin: null, jusqua: null, muette: false, dernierSigne: e.a })
    case 'tour.fini': {
      if (!ouverte(b, e.fenetreId)) return false
      // Un refus ou Échap n'envoie aucune alerte : la fin du tour ferme les accords restés ouverts.
      fermerAccords(b, e.fenetreId!)
      const { fin, jusqua } = e.donnees
      return b.modifier('fenetres', e.fenetreId, { tour: null, derniereFin: fin, jusqua: fin === 'quota' ? (jusqua ?? null) : null, muette: false, dernierSigne: e.a })
    }

    case 'demande.ouverte': {
      const { demandeId, genre, texte, choix } = e.donnees
      if (b.table('demandes').has(demandeId)) return false
      return b.mettre('demandes', demandeId, { id: demandeId, genre, texte, choix, etapeId: e.etapeId ?? null, fenetreId: e.fenetreId ?? null, seq: e.seq })
    }
    case 'demande.repondue': {
      const d = b.table('demandes').get(e.donnees.demandeId)
      if (d === undefined) return false
      b.oter('demandes', d.id)
      const etape = d.etapeId === null ? undefined : b.table('etapes').get(d.etapeId)
      if (etape === undefined || etape.retiree) return true
      if (d.genre === 'feu_vert') b.modifier('etapes', etape.id, { feuVert: true })
      if (d.genre === 'trois_retours') b.modifier('etapes', etape.id, { retours: 0 })
      if (d.genre === 'question' && etape.genre === 'decision') b.modifier('etapes', etape.id, { terminee: true })
      return true
    }

    case 'rendu.prevu':
      return b.table('etapes').has(e.etapeId!) && b.mettre('operations', e.donnees.operation, { id: e.donnees.operation, nature: 'rendu', etapeId: e.etapeId!, seq: e.seq })
    case 'rendu.arrete': {
      const connu = b.table('operations').has(e.donnees.operation)
      b.oter('operations', e.donnees.operation)
      return connu
    }
    case 'etape.rendue': {
      if (e.donnees.operation !== undefined) b.oter('operations', e.donnees.operation)
      const etape = b.table('etapes').get(e.etapeId!)
      if (etape === undefined || etape.retiree || etape.terminee) return false
      const { commit } = e.donnees
      return b.modifier('etapes', etape.id, {
        rendu: { commit, fenetreId: e.fenetreId!, seq: e.seq },
        verdict: commit !== null && etape.rendu?.commit === commit ? etape.verdict : null,
        renvoi: null,
        terminee: commit === null,
        sansPreuve: commit === null,
      })
    }
    case 'controle.rendu': {
      const etape = b.table('etapes').get(e.etapeId!)
      const { commit, conforme, corrections } = e.donnees
      // Un verdict vaut pour ce commit exact, et vient d'une autre fenêtre que celle qui l'a produit.
      if (etape === undefined || etape.retiree || etape.terminee || etape.rendu?.commit !== commit || etape.rendu.fenetreId === e.fenetreId) return false
      return b.modifier('etapes', etape.id, { verdict: { conforme, corrections }, retours: etape.retours + (conforme ? 0 : 1) })
    }

    case 'fusion.prevue':
      return b.table('etapes').has(e.etapeId!) && b.mettre('operations', e.donnees.operation, { id: e.donnees.operation, nature: 'fusion', etapeId: e.etapeId!, seq: e.seq })
    case 'fusion.testee':
      return b.table('operations').has(e.donnees.operation)
    case 'fusion.arretee': {
      const { operation, cause } = e.donnees
      const connue = b.table('operations').has(operation)
      b.oter('operations', operation)
      const etape = b.table('etapes').get(e.etapeId!)
      if (!connue || etape === undefined || etape.retiree || etape.terminee) return false
      // L'agent n'y est pour rien : on recommencera, son contrôle reste valable.
      if (cause === 'main_a_bouge' || cause === 'fichiers_de_tony' || cause === 'erreur') return true
      return b.modifier('etapes', etape.id, { renvoi: cause, verdict: null, retours: etape.retours + 1 })
    }
    case 'travail.fusionne': {
      const { operation, source, commit } = e.donnees
      b.oter('operations', operation)
      const etape = b.table('etapes').get(e.etapeId!)
      if (etape === undefined || etape.terminee || etape.rendu?.commit !== source) return false
      // Le travail est dans `main` : ce fait l'emporte, même si l'étape venait d'être retirée.
      return b.modifier('etapes', etape.id, { fusion: { commit, seq: e.seq }, terminee: true, retiree: false, renvoi: null })
    }

    case 'fusion.annulee': {
      const etape = b.table('etapes').get(e.etapeId!)
      if (etape === undefined || etape.fusion === null) return false
      b.modifier('phases', etape.phaseId, { terminee: false })
      return b.modifier('etapes', etape.id, { fusion: null, terminee: false, rendu: null, verdict: null, renvoi: null, retours: 0, annulee: e.seq })
    }

    // Faits gardés pour l'historique, sans effet sur l'état.
    case 'consigne.donnee':
    case 'dossier.ouvert':
    case 'dossier.ferme':
    case 'message.envoye':
    case 'jetons.releves':
    case 'quota.releve':
    case 'erreur':
      return true
  }
}

function ouverte(b: Brouillon, fenetreId: string | undefined): boolean {
  return fenetreId !== undefined && b.table('fenetres').get(fenetreId)?.ouverte === true
}

function fermerAccords(b: Brouillon, fenetreId: string): void {
  for (const d of [...b.table('demandes').values()]) if (d.fenetreId === fenetreId && (d.genre === 'accord' || d.genre === 'approbation')) b.oter('demandes', d.id)
}

// ---------- Ce que l'écran affiche ----------

export type NomEtat = 'a_venir' | 'attend_toi' | 'travaille' | 'patiente' | 'termine' | 'echoue' | 'interrompu' | 'inconnu' | 'retiree'

export type Cause =
  | { type: 'prete' }
  | { type: 'attend_etapes' | 'bloquee_par'; etapes: readonly string[] }
  | { type: 'demande'; demandeId: string }
  | { type: 'quota'; jusqua: number | null }
  | { type: 'controle' | 'correction' | 'fusion' | 'repos' }

export interface EtatEtape {
  readonly nom: NomEtat
  readonly cause?: Cause
}

/** L'état d'une case. Ne dépend que des faits, jamais de l'heure : le même en direct et rejoué. */
export function etatEtape(etat: EtatProjet, etapeId: string): EtatEtape | null {
  const etape = etat.etapes.get(etapeId)
  if (etape === undefined) return null
  if (etape.retiree) return { nom: 'retiree' }

  const fenetres = dernieresFenetres(etat, etapeId)
  const demande = [...etat.demandes.values()].find((d) => d.etapeId === etapeId || (d.fenetreId !== null && fenetres.some((f) => f.id === d.fenetreId)))
  if (demande !== undefined) return { nom: 'attend_toi', cause: { type: 'demande', demandeId: demande.id } }
  if (etape.terminee) return { nom: 'termine' }

  if (fenetres.length === 0) {
    const retirees = etape.apres.filter((x) => etat.etapes.get(x)?.retiree)
    if (retirees.length > 0) return { nom: 'a_venir', cause: { type: 'bloquee_par', etapes: retirees } }
    const attendues = etape.apres.filter((x) => etat.etapes.get(x)?.terminee !== true)
    return { nom: 'a_venir', cause: attendues.length > 0 ? { type: 'attend_etapes', etapes: attendues } : { type: 'prete' } }
  }

  const utiles = fenetres.filter((f) => f.tour !== null || !sansSouci(etape, f))
  if (utiles.some((f) => f.derniereFin === 'erreur')) return { nom: 'echoue' }
  if (utiles.some((f) => f.derniereFin === 'echap' || f.derniereFin === 'arret' || !f.ouverte)) return { nom: 'interrompu' }
  if (utiles.some((f) => f.muette)) return { nom: 'inconnu' }
  if (utiles.some((f) => f.tour !== null)) return { nom: 'travaille' }

  const quota = utiles.find((f) => f.derniereFin === 'quota')
  if (quota !== undefined) return { nom: 'patiente', cause: { type: 'quota', jusqua: quota.jusqua } }
  if (etape.renvoi !== null || etape.verdict?.conforme === false) return { nom: 'patiente', cause: { type: 'correction' } }
  if (etape.verdict?.conforme === true) return { nom: 'patiente', cause: { type: 'fusion' } }
  if (etape.rendu !== null) return { nom: 'patiente', cause: { type: 'controle' } }
  return { nom: 'patiente', cause: { type: 'repos' } }
}

const rangees = new WeakMap<object, Map<string | null, FenetreConnue[]>>()
/** Fenêtres d'une étape, `null` pour celles du chef. Rangées une fois par état : un gros projet en a des milliers. */
export function fenetresPar(etat: EtatProjet, etapeId: string | null): readonly FenetreConnue[] {
  let r = rangees.get(etat.fenetres)
  if (r === undefined) {
    rangees.set(etat.fenetres, (r = new Map()))
    for (const f of etat.fenetres.values()) {
      const l = r.get(f.etapeId)
      if (l === undefined) r.set(f.etapeId, [f])
      else l.push(f)
    }
  }
  return r.get(etapeId) ?? []
}

/** Seule compte la dernière fenêtre de chaque rôle : un agent remplacé ne marque plus la case. */
function dernieresFenetres(etat: EtatProjet, etapeId: string): FenetreConnue[] {
  const parRole = new Map<Role, FenetreConnue>()
  for (const f of fenetresPar(etat, etapeId)) {
    if (f.seq < etat.etapes.get(etapeId)!.annulee) continue
    const autre = parRole.get(f.role)
    if (autre === undefined || f.seq > autre.seq) parRole.set(f.role, f)
  }
  return [...parRole.values()]
}

/** La fenêtre a fait sa part : qu'elle soit fermée ou arrêtée ensuite ne change rien à la case. */
function sansSouci(etape: Etape, f: FenetreConnue): boolean {
  if (f.role === 'controle') {
    // Un contrôleur parti au repos n'est pas une panne : l'étape attend simplement un contrôle.
    return etape.verdict !== null || etape.renvoi !== null || (!f.ouverte && f.derniereFin === 'normale')
  }
  return etape.rendu?.fenetreId === f.id && etape.renvoi === null && etape.verdict?.conforme !== false
}

/** Fenêtres encore ouvertes, dans l'ordre d'ouverture. */
export function fenetresOuvertes(etat: EtatProjet): FenetreConnue[] {
  return [...etat.fenetres.values()].filter((f) => f.ouverte).sort((x, y) => x.seq - y.seq)
}

/** Fenêtres rattachées à une étape, corrections comprises. */
export function fenetresDeLEtape(etat: EtatProjet, etapeId: string): string[] {
  return [...etat.fenetres.values()].filter((f) => f.etapeId === etapeId).map((f) => f.id)
}
