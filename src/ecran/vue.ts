/** De l'état aux mots et aux symboles de la maquette. Fonctions pures : même faits, même écran. */
import { ETAT_VIDE, etatEtape, fenetresPar, rejouer, type Demande, type Etape, type EtatProjet, type FenetreConnue } from '../partage/etat.ts'
import type { Evenement } from '../partage/evenements.ts'

export type Signe = 'work' | 'wait' | 'done' | 'hold' | 'queue' | 'fail' | 'cut' | 'lost'
export const MOTS: Record<Signe, string> = { work: 'Travaille', wait: 'T’attend', done: 'Terminé', hold: 'Patiente', queue: 'À venir', fail: 'Échoué', cut: 'Interrompu', lost: 'Inconnu' }
/** Ce qui presse d'abord. */
const RANG: Record<Signe, number> = { wait: 0, fail: 1, cut: 2, lost: 3, work: 4, hold: 5, queue: 6, done: 7 }

const SIGNES = { a_venir: 'queue', attend_toi: 'wait', travaille: 'work', patiente: 'hold', termine: 'done', echoue: 'fail', interrompu: 'cut', inconnu: 'lost', retiree: 'queue' } as const
export const signeEtape = (etat: EtatProjet, etapeId: string): Signe => SIGNES[etatEtape(etat, etapeId)?.nom ?? 'a_venir']

export function signeFenetre(etat: EtatProjet, f: FenetreConnue): Signe {
  if ([...etat.demandes.values()].some((d) => d.fenetreId === f.id)) return 'wait'
  if (!f.ouverte) return remplacee(etat, f) ? 'done' : f.derniereFin === 'arret' || f.fermee === 'morte' ? 'cut' : f.derniereFin === 'erreur' ? 'fail' : 'done'
  if (f.muette) return 'lost'
  if (f.tour !== null) return 'work'
  return f.derniereFin === 'erreur' ? 'fail' : f.derniereFin === 'echap' ? 'cut' : 'hold'
}

/** Un autre agent a pris sa place, ou l'étape est finie : son arrêt n'est plus un souci. */
function remplacee(etat: EtatProjet, f: FenetreConnue): boolean {
  if (f.etapeId !== null && etat.etapes.get(f.etapeId)?.terminee) return true
  return fenetresPar(etat, f.etapeId).some((g) => g.seq > f.seq && g.role === f.role)
}

/** L'agent est là, mais son abonnement est vide. */
export const attendQuota = (f: FenetreConnue): boolean => f.ouverte && !f.muette && f.tour === null && f.derniereFin === 'quota'
/** Ta réponse d'abord, puis les arrêts, le quota, et enfin ceux qui travaillent. */
const rangFenetre = ({ f, signe }: { f: FenetreConnue; signe: Signe }): number => (signe === 'hold' && attendQuota(f) ? RANG.lost + 0.5 : RANG[signe])

/** À demander à l'utilisateur ou à lui montrer : les fenêtres ouvertes, plus celles arrêtées dont le travail reste en plan. */
export function fenetresUtiles(etat: EtatProjet): { f: FenetreConnue; signe: Signe }[] {
  return [...etat.fenetres.values()].map((f) => ({ f, signe: signeFenetre(etat, f) })).filter(({ f, signe }) => f.ouverte || signe === 'cut' || signe === 'fail').sort((a, b) => rangFenetre(a) - rangFenetre(b) || a.f.seq - b.f.seq)
}

export const etapesVisibles = (etat: EtatProjet): Etape[] => [...etat.etapes.values()].filter((e) => !e.retiree)
/** Ajoutée par l'utilisateur et pas encore lancée : son nom et son IA se changent encore. */
export const aTony = (e: Etape): boolean => e.creeePar === 'toi' && !e.feuVert

export function nomPhase(etat: EtatProjet, phaseId: string): string {
  const nom = etat.phases.get(phaseId)?.nom ?? ''
  return /^\p{L}{0,2}\d/u.test(nom) ? nom : `P${[...etat.phases.keys()].indexOf(phaseId) + 1} ${nom}`
}

/** Nom que portera la prochaine phase : après « P9 … », « P10 ». */
export function prochainePhase(etat: EtatProjet): string {
  const numeros = [...etat.phases.keys()].flatMap((id) => /^P(\d+)/.exec(nomPhase(etat, id))?.[1] ?? []).map(Number)
  return `P${Math.max(0, ...numeros) + 1}`
}

/** Une phase est passée quand le chef le dit, ou quand tout y est fini et que la suivante a commencé. */
export function phasePassee(etat: EtatProjet, phaseId: string): boolean {
  if (etat.phases.get(phaseId)?.terminee) return true
  const cles = [...etat.phases.keys()]
  const etapes = etapesVisibles(etat).filter((e) => e.phaseId === phaseId)
  return cles.indexOf(phaseId) < cles.length - 1 && etapes.length > 0 && etapes.every((e) => e.terminee)
}

/** Colonne de chaque étape : après toutes celles dont elle dépend, dans sa phase. */
export function vagues(etapes: readonly Etape[]): Map<string, number> {
  const parId = new Map(etapes.map((e) => [e.id, e]))
  const vues = new Map<string, number>()
  const calculer = (e: Etape, chemin: ReadonlySet<string>): number => {
    const connue = vues.get(e.id)
    if (connue !== undefined) return connue
    const avant = e.apres.flatMap((id) => (chemin.has(id) ? [] : (parId.get(id) ?? [])))
    const n = avant.length === 0 ? 0 : 1 + Math.max(...avant.map((x) => calculer(x, new Set([...chemin, e.id]))))
    vues.set(e.id, n)
    return n
  }
  for (const e of etapes) calculer(e, new Set())
  return vues
}

// ---------- Le récit ----------

const heures = new Intl.DateTimeFormat('fr-FR', { hour: 'numeric', minute: '2-digit' })
const mois = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' })
const jours = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })
export const heure = (a: number): string => heures.format(a).replace(':', ' h ')
export const jour = (a: number): string => jours.format(a)
export function periode(a: number, b: number): string {
  if (jour(a) === jour(b)) return `Le ${mois.format(a)}`
  const [d, f] = [new Date(a), new Date(b)]
  return `${d.getMonth() === f.getMonth() && d.getFullYear() === f.getFullYear() ? d.getDate() : mois.format(a)} au ${mois.format(b)}`
}
export const quand = (a: number, maintenant = Date.now()): string => (new Date(a).toDateString() === new Date(maintenant).toDateString() ? heure(a) : jour(a))
export function depuis(a: number, maintenant = Date.now()): string {
  const min = Math.max(0, Math.round((maintenant - a) / 60_000))
  return min < 1 ? 'à l’instant' : min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} j`
}

/** Ce qu'un fait raconte, au passé : « @lynx a rendu ». `null` : fait interne, sans intérêt pour l'utilisateur. */
export function dire(e: Evenement): { qui: string; quoi: string } | null {
  const qui = e.acteur === 'toi' ? 'Toi' : e.acteur === 'app' ? 'Cadran' : e.acteur
  const dit = (quoi: string, autre = qui): { qui: string; quoi: string } => ({ qui: autre, quoi })
  switch (e.type) {
    case 'consigne.donnee': return dit(`as donné une consigne : ${court(e.donnees.texte)}`)
    case 'phase.creee': return dit(`a ouvert la phase « ${e.donnees.nom} »`)
    case 'phase.terminee': return dit('a terminé la phase')
    case 'etape.creee': return dit(e.acteur === 'toi' ? 'as ajouté cette étape' : 'a prévu cette étape')
    case 'etape.renommee': return dit(`${e.acteur === 'toi' ? 'as' : 'a'} renommé l’étape « ${e.donnees.titre} »`)
    case 'etape.retiree': return dit(`${e.acteur === 'toi' ? 'as' : 'a'} retiré l’étape`)
    case 'fenetre.ouverte': return dit(e.role === 'controle' ? 'a commencé le contrôle' : e.role === 'chef' ? 'a pris la tête du projet' : 'a commencé')
    case 'fenetre.fermee': return e.donnees.raison === 'morte' ? dit(e.resume && !e.resume.endsWith("s'est arrêté") ? `s’est arrêté : ${e.resume}` : 's’est arrêté', nomDans(e)) : e.donnees.raison === 'toi' ? dit(`as fermé ${nomDans(e)}`) : e.donnees.raison === 'app' ? dit((e.resume?.endsWith('arrêt de Cadran') || e.resume?.endsWith('arrêt de TDeck')) ? `coupé : app fermée à ${heure(e.a)}` : e.resume?.endsWith('projet retiré') ? 'arrêté : projet retiré' : 'a été fermé', nomDans(e)) : null
    case 'fenetre.muette': return dit('ne donne plus de nouvelles', nomDans(e))
    case 'reprise': return dit(e.acteur === 'toi' ? 'as relancé l’agent' : 'a relancé l’agent')
    case 'tour.fini': return e.donnees.fin === 'normale' ? null : dit(e.donnees.fin === 'quota' ? `s’est arrêté : quota atteint${e.donnees.jusqua ? ` jusqu’à ${heure(e.donnees.jusqua)}` : ''}` : e.donnees.fin === 'erreur' ? 's’est arrêté sur une erreur' : 'a été interrompu')
    case 'demande.ouverte': return dit(e.donnees.genre === 'accord' ? `demande ton accord : ${court(e.donnees.texte)}` : e.donnees.genre === 'feu_vert' ? 'attend ton feu vert' : `te demande : ${court(e.donnees.texte)}`)
    case 'demande.repondue': return e.acteur === 'toi' ? dit(`as répondu « ${e.donnees.choix} »`) : null
    case 'etape.rendue': return dit(`a rendu : ${e.resume ?? 'son travail'}`)
    case 'controle.rendu': return dit(e.donnees.conforme ? 'a contrôlé : conforme' : `a demandé une correction : ${e.donnees.corrections[0] ?? 'voir ses messages'}${e.donnees.corrections.length > 1 ? ` (et ${e.donnees.corrections.length - 1} de plus)` : ''}`)
    case 'fusion.arretee': return dit({ conflit: 'n’a pas pu fusionner : deux agents ont changé les mêmes lignes', tests: 'n’a pas fusionné : les tests ne passent pas', delai: 'n’a pas fusionné : les tests durent trop longtemps', main_a_bouge: '', fichiers_de_tony: 'attend pour fusionner : tu modifies ces fichiers', erreur: 'n’a pas pu fusionner' }[e.donnees.cause]) as { qui: string; quoi: string }
    case 'fusion.annulee': return dit('as annulé ce travail')
    case 'travail.fusionne': return dit('a fusionné le travail')
    case 'message.envoye': return e.acteur === 'app' ? null : dit(`${e.acteur === 'toi' ? 'as' : 'a'} écrit : ${e.donnees.sujet}`)
    case 'erreur': return dit(court(e.donnees.texte))
    default: return null
  }
}
const nomDans = (e: Evenement): string => /@[\p{L}\p{N}_-]+/u.exec(e.resume ?? '')?.[0] ?? 'L’agent'
const court = (t: string): string => (t.length > 140 ? `${t.slice(0, 139).trimEnd()}…` : t)

/** Pourquoi chaque étape a été refusée la dernière fois, en une phrase. */
export function motifsRefus(faits: readonly Evenement[], jusqua = Infinity): Map<string, string> {
  const m = new Map<string, string>()
  for (const e of faits) {
    if (e.seq > jusqua) break
    if (e.type === 'controle.rendu' && !e.donnees.conforme) m.set(e.etapeId!, court(e.donnees.corrections[0] ?? 'voir ses messages'))
    if (e.type === 'fusion.arretee' && ['conflit', 'tests', 'delai'].includes(e.donnees.cause)) m.set(e.etapeId!, { conflit: 'mêmes lignes changées par un autre agent', tests: 'les tests ne passent pas', delai: 'les tests durent trop longtemps' }[e.donnees.cause as 'conflit' | 'tests' | 'delai'])
  }
  return m
}

export interface Ligne { readonly qui: string; readonly quoi: string; readonly a: number | null; readonly signe: Signe }

/** Volet d'une étape : ce qui se passe maintenant, puis l'histoire, du plus récent au plus ancien. */
export function recitEtape(etat: EtatProjet, faits: readonly Evenement[], etapeId: string): Ligne[] {
  const fenetres = fenetresPar(etat, etapeId)
  const ids = new Set(fenetres.map((f) => f.id))
  const lignes: Ligne[] = fenetres.filter((f) => f.ouverte && f.tour !== null && signeFenetre(etat, f) === 'work').map((f) => ({ qui: f.nom, quoi: f.role === 'controle' ? 'contrôle' : 'travaille', a: f.tour!.depuis, signe: 'work' as const }))
  for (let i = faits.length - 1; i >= 0 && lignes.length < 200; i--) {
    const e = faits[i]!
    if (e.seq > etat.seq || !(e.fenetreId === undefined ? e.etapeId === etapeId : ids.has(e.fenetreId))) continue
    const d = dire(e)
    if (d === null || d.quoi === '') continue
    const signe = signeFait(etat, e, lignes.length === 0)
    // Le texte entier est déjà écrit au-dessus des boutons.
    lignes.push({ ...d, ...(signe === 'wait' && e.type === 'demande.ouverte' ? { quoi: e.donnees.genre === 'accord' ? 'demande ton accord' : 'attend ta réponse' } : {}), a: e.a, signe })
  }
  return lignes
}

// ---------- L'historique du projet ----------

/** `ia:codex`, `agent:@lynx`, `toi`, ou vide pour tout voir. */
export type Filtre = string
export interface LigneProjet extends Ligne { readonly id: string; readonly a: number; readonly etape: Etape | null }

const concerne = (etat: EtatProjet, e: Evenement, filtre: Filtre): boolean => {
  if (filtre === '') return true
  if (filtre === 'toi') return e.acteur === 'toi'
  const f = e.fenetreId === undefined ? undefined : etat.fenetres.get(e.fenetreId)
  return f !== undefined && (filtre.startsWith('ia:') ? f.ia === filtre.slice(3) : f.nom === filtre.slice(6))
}
/** Étape d'un fait, même quand il ne porte que sa fenêtre. */
const etapeDe = (etat: EtatProjet, e: Evenement): Etape | null => etat.etapes.get(e.etapeId ?? etat.fenetres.get(e.fenetreId ?? '')?.etapeId ?? '') ?? null

/** Tout ce qui s'est passé, du plus récent au plus ancien. */
export function recitProjet(etat: EtatProjet, faits: readonly Evenement[], filtre: Filtre = ''): LigneProjet[] {
  const lignes: LigneProjet[] = []
  for (let i = faits.length - 1; i >= 0; i--) {
    const e = faits[i]!
    if (e.seq > etat.seq || !concerne(etat, e, filtre)) continue
    const d = dire(e)
    if (d !== null && d.quoi !== '') lignes.push({ ...d, id: e.id, a: e.a, signe: signeFait(etat, e, e.type !== 'fenetre.fermee'), etape: etapeDe(etat, e) })
  }
  return lignes
}

export interface Absence { readonly seq: number; readonly a: number }
/** Au-delà, l'utilisateur était parti : à son retour, on lui dit ce qui a changé. */
export const ABSENCE_MS = 10 * 60_000

/** Ce qu'il a manqué : les étapes finies, puis ce qui a mal tourné ou l'attend. `null` : rien à dire. */
export function depuisVisite(etat: EtatProjet, faits: readonly Evenement[], absence: Absence): { finies: Etape[]; lignes: LigneProjet[] } | null {
  const neufs = faits.filter((e) => e.seq > absence.seq)
  const avant = rejouer(faits.filter((e) => e.seq <= absence.seq), ETAT_VIDE)
  const finies = etapesVisibles(etat).filter((e) => e.terminee && !avant.etapes.get(e.id)?.terminee)
  const soucis = new Set(neufs.filter((e) =>
    (e.type === 'demande.ouverte' && etat.demandes.has(e.donnees.demandeId))
    || (e.type === 'controle.rendu' && !e.donnees.conforme) || e.type === 'fusion.arretee'
    || (e.type === 'fenetre.fermee' && e.donnees.raison === 'morte') || (e.type === 'tour.fini' && (e.donnees.fin === 'erreur' || e.donnees.fin === 'quota')),
  ).map((e) => e.id))
  // Une étape finie depuis n'a plus de souci à raconter.
  const lignes = recitProjet(etat, neufs).filter((l) => soucis.has(l.id) && !l.etape?.terminee)
  return finies.length === 0 && lignes.length === 0 ? null : { finies, lignes }
}

/** L'historique entier dans un fichier lisible partout, rangé par phase puis par étape. */
export function enMarkdown(etat: EtatProjet, faits: readonly Evenement[], nomIa: (id: string) => string, maintenant = Date.now()): string {
  const net = (t: string): string => t.replace(/\s+/g, ' ').trim()
  const date = (a: number): string => `${jour(a)} ${heure(a)}`
  const lignes = recitProjet(etat, faits).reverse()
  const ligne = (l: LigneProjet): string => `- ${date(l.a)} : **${l.qui}** ${net(l.quoi)}`
  const p = etat.projet!
  const { etapes: chiffres } = mesures(etat, faits, maintenant)
  const compte = (id: string): string => { const m = chiffres.get(id); return m === undefined || m.jetons === 0 ? '' : `. ${enJetons(m.jetons + m.relus)} ${motJetons(m.relus)}` }
  const texte = [`# Historique de ${p.nom}`, '', `Exporté de Cadran le ${date(maintenant)}. Dossier : \`${p.dossier}\``]
  for (const phaseId of etat.phases.keys()) {
    texte.push('', `## ${nomPhase(etat, phaseId)}`)
    for (const e of etapesVisibles(etat).filter((x) => x.phaseId === phaseId)) {
      const agents = [...new Set(fenetresPar(etat, e.id).map((f) => `${f.nom} (${nomIa(f.ia)}${f.role === 'controle' ? ', contrôle' : ''})`))]
      const rendu = faits.findLast((x) => x.type === 'etape.rendue' && x.etapeId === e.id)
      texte.push('', `### ${e.code} ${net(e.titre)}`, '', `${MOTS[signeEtape(etat, e.id)]}${agents.length > 0 ? `, par ${agents.join(', ')}` : ''}${rendu?.type === 'etape.rendue' && rendu.donnees.commit !== null ? `. Commit ${rendu.donnees.commit.slice(0, 7)}` : ''}${compte(e.id)}`, '', ...lignes.filter((l) => l.etape?.id === e.id).map(ligne))
    }
  }
  const reste = lignes.filter((l) => l.etape === null || l.etape.retiree)
  if (reste.length > 0) texte.push('', '## Projet', '', ...reste.map(ligne))
  return `${texte.join('\n')}\n`
}

/** Un arrêt n'est un souci que s'il est le dernier mot de l'histoire. */
function signeFait(etat: EtatProjet, e: Evenement, dernier: boolean): Signe {
  if (e.type === 'demande.ouverte' && etat.demandes.has(e.donnees.demandeId)) return 'wait'
  if (!dernier) return 'done'
  if (e.type === 'tour.fini') return e.donnees.fin === 'echap' ? 'cut' : 'fail'
  return e.type === 'fenetre.fermee' ? 'cut' : e.type === 'fenetre.muette' ? 'lost' : 'done'
}

/** Dernière chose faite par chaque fenêtre. */
export function derniersGestes(faits: readonly Evenement[], jusqua = Infinity): Map<string, string> {
  const m = new Map<string, string>()
  for (const e of faits) {
    if (e.seq > jusqua) break
    if (e.fenetreId === undefined) continue
    if (e.type === 'demande.repondue') m.set(e.fenetreId, 'a eu ta réponse')
    else if (e.type === 'demande.ouverte') m.set(e.fenetreId, e.donnees.genre === 'accord' ? 'demande ton accord' : 'attend ta réponse')
    if (e.type.startsWith('demande.')) continue
    if (e.type === 'reprise' || e.type === 'etape.creee') {
      m.set(e.fenetreId, e.type === 'reprise' ? 'a repris' : `a prévu « ${e.donnees.titre} »`)
      continue
    }
    const d = dire(e)
    if (d !== null && d.quoi !== '') m.set(e.fenetreId!, d.quoi)
  }
  return m
}

export function titreDemande(etat: EtatProjet, d: Demande): string {
  const etape = d.etapeId === null ? undefined : etat.etapes.get(d.etapeId)
  const nom = d.fenetreId === null ? undefined : etat.fenetres.get(d.fenetreId)?.nom
  switch (d.genre) {
    case 'accord': return `${nom ?? 'Un agent'} attend ton accord`
    case 'question': return `${nom ?? 'Le chef'} attend ta réponse`
    case 'feu_vert': return `${etape?.titre ?? 'Une étape'} attend ton feu vert`
    case 'trois_retours': return `${etape?.titre ?? 'Une étape'} : ${etape?.retours ?? 3} retours`
    case 'chef_arrete': return 'Le chef est arrêté'
    case 'projet_arrete': return 'Le projet est arrêté'
    case 'fichier_suspect': return 'Fichier à vérifier'
    case 'fichier_illisible': return 'Fichier illisible'
    case 'travail_restant': return 'Travail resté de côté'
    case 'fichiers_de_tony': return 'Tes fichiers bloquent une fusion'
    case 'approbation': return `${nom ?? 'Codex'} attend ton approbation`
  }
}

// ---------- L'axe du temps ----------

/** Une pause de plus de cinq minutes compte pour cinq : une nuit sans travail n'écrase pas le reste. */
const PAUSE_MAX = 5 * 60_000

export interface Axe {
  /** Position de chaque fait, de 0 à 100. */
  readonly x: readonly number[]
  readonly barres: readonly number[]
  readonly reperes: readonly { readonly phaseId: string; readonly debut: number; readonly fin: number }[]
}

export function axe(faits: readonly Evenement[]): Axe {
  const x: number[] = []
  let somme = 0
  for (let i = 0; i < faits.length; i++) x.push((somme += i === 0 ? 0 : Math.min(PAUSE_MAX, Math.max(1, faits[i]!.a - faits[i - 1]!.a))))
  for (let i = 0; i < x.length; i++) x[i] = somme === 0 ? 100 : (x[i]! / somme) * 100

  const ouvertes = new Set<string>()
  const barres: number[] = []
  let i = 0
  for (let b = 0; b < 50; b++) {
    // Le plus haut du créneau : une fenêtre courte ne disparaît pas entre deux barres.
    let haut = ouvertes.size
    while (i < faits.length && (x[i]! < (b + 1) * 2 || b === 49)) {
      const e = faits[i++]!
      if (e.type === 'fenetre.ouverte' || e.type === 'reprise') ouvertes.add(e.fenetreId!)
      else if (e.type === 'fenetre.fermee') ouvertes.delete(e.fenetreId!)
      haut = Math.max(haut, ouvertes.size)
    }
    barres.push(haut)
  }
  const debuts = faits.flatMap((e, k) => (e.type === 'phase.creee' ? [{ phaseId: e.phaseId!, debut: x[k]! }] : []))
  return { x, barres, reperes: debuts.map((d, k) => ({ ...d, fin: debuts[k + 1]?.debut ?? 100 })) }
}

/** Dernier fait connu à cet instant de l'axe. */
export function rangA(a: Axe, t: number): number {
  let bas = 0
  let haut = a.x.length
  while (bas < haut) {
    const m = (bas + haut) >> 1
    if (a.x[m]! <= t) bas = m + 1
    else haut = m
  }
  return bas
}

export const etatA = (faits: readonly Evenement[], rang: number): EtatProjet => rejouer(faits.slice(0, rang), ETAT_VIDE)

// ---------- Quotas ----------

export interface VueJauge { readonly pour: number; readonly ecoule: number | null; readonly remise: string; readonly allure: string; readonly signe: Signe; readonly vieux: boolean }
const DUREES = { '5h': 5 * 3_600_000, semaine: 7 * 86_400_000 } as const

export function vueJauge(j: { utilise: number; jusqua: number | null }, fenetre: '5h' | 'semaine', releve: number, maintenant: number): VueJauge {
  const duree = DUREES[fenetre]
  // La remise à zéro est passée depuis le relevé : la jauge est repartie de zéro.
  const passee = j.jusqua !== null && j.jusqua <= maintenant
  const pour = passee ? 0 : Math.round(j.utilise)
  const reste = j.jusqua === null || passee ? null : j.jusqua - maintenant
  const ecoule = reste === null ? null : Math.min(100, Math.max(0, Math.round((1 - reste / duree) * 100)))
  const vite = ecoule !== null && pour > ecoule
  const vieux = maintenant - releve > 10 * 60_000
  const pleinDans = vite && pour > 0 ? ((100 - pour) * (duree - reste!)) / pour : null
  return {
    pour, ecoule, vieux, remise: reste === null ? (pour === 0 ? 'Pas encore entamé' : '') : `Remise à zéro ${momentRemise(j.jusqua!, maintenant)}, dans ${duree === DUREES['5h'] ? precis(reste) : dureeCourte(reste)}`,
    allure: vieux ? `Relevé à ${heure(releve)}, pas de nouvelle depuis` : pour >= 100 ? 'Plein' : pleinDans !== null && pleinDans < reste! ? `Plein dans ${dureeCourte(pleinDans)} à ce rythme` : ecoule === null || ecoule - pour > 25 ? 'Large marge, à utiliser' : 'Bon rythme',
    signe: vieux ? 'queue' : pour >= 100 ? 'fail' : vite ? 'wait' : 'done',
  }
}
const semaine = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' })
/** « à 20 h 23 », « demain à 7 h 40 », « mardi à 9 h 00 ». */
function momentRemise(a: number, maintenant: number): string {
  const minuit = (t: number): number => new Date(t).setHours(0, 0, 0, 0)
  const ecart = Math.round((minuit(a) - minuit(maintenant)) / 86_400_000)
  return `${ecart === 0 ? '' : ecart === 1 ? 'demain ' : `${semaine.format(a)} `}à ${heure(a)}`
}
const deux = (n: number): string => String(n).padStart(2, '0')
export function dureeCourte(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s >= 86_400 ? `${Math.floor(s / 86_400)} j ${Math.floor((s % 86_400) / 3600)} h` : `${Math.floor(s / 3600)} h ${deux(Math.floor((s % 3600) / 60))}`
}
const precis = (ms: number): string => `${dureeCourte(ms)} min ${deux(Math.floor(ms / 1000) % 60)} s`
export const enJetons = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.', ',')} M` : n >= 1000 ? `${Math.round(n / 1000)} k` : String(n))

/** « jetons, dont 2,1 M relus ». Sans relus connus (avant la 0.1.6), on ne prétend rien. */
export const motJetons = (relus: number): string => (relus > 0 ? `jetons, dont ${enJetons(relus)} relus` : 'jetons')

export type Teinte = 'toi' | 'fini' | 'echoue' | 'interrompu' | 'fige' | 'controle' | 'corrige' | 'travail' | 'quota' | 'prete' | 'bloquee' | 'attend'
export const auTravail = (f: FenetreConnue): boolean => f.ouverte && f.tour !== null && !f.muette

export function teinteEtape(etat: EtatProjet, id: string): { teinte: Teinte; mot: string } {
  const etape = etat.etapes.get(id)
  const statut = etatEtape(etat, id)
  switch (statut?.nom) {
    case 'attend_toi': return { teinte: 'toi', mot: 'T’attend' }
    case 'termine': return { teinte: 'fini', mot: 'Terminé' }
    case 'echoue': return { teinte: 'echoue', mot: 'Échoué' }
    case 'interrompu': return { teinte: 'interrompu', mot: 'Interrompu' }
    case 'inconnu': return { teinte: 'fige', mot: 'Ne répond plus' }
    case 'travaille':
      if (fenetresPar(etat, id).some(f => f.role === 'controle' && auTravail(f))) return { teinte: 'controle', mot: 'En contrôle' }
      if (etape?.verdict?.conforme === false || etape?.renvoi) return { teinte: 'corrige', mot: 'Corrige' }
      return { teinte: 'travail', mot: 'Au travail' }
    case 'patiente':
      if (statut.cause?.type === 'quota') return { teinte: 'quota', mot: 'Attend le quota' }
      if (statut.cause?.type === 'correction') return { teinte: 'corrige', mot: 'À corriger' }
      if (statut.cause?.type === 'fusion' || [...etat.operations.values()].some(op => op.nature === 'fusion' && op.etapeId === id)) return { teinte: 'controle', mot: 'Fusion' }
      if (statut.cause?.type === 'controle') return { teinte: 'controle', mot: 'À contrôler' }
      return { teinte: 'quota', mot: 'Au repos' }
    default:
      if (statut?.cause?.type === 'bloquee_par') return { teinte: 'bloquee', mot: 'Bloquée' }
      if (statut?.cause?.type === 'attend_etapes') return { teinte: 'attend', mot: 'Attend' }
      return { teinte: 'prete', mot: 'Prête' }
  }
}

export function phaseChoisie(etat: EtatProjet, id: string | null): string | undefined {
  const phases = [...etat.phases.keys()]
  return etat.etapes.get(id ?? '')?.phaseId ?? phases.findLast(p => !phasePassee(etat, p)) ?? phases.at(-1)
}

export function dureeCase(ms: number): string {
  const m = Math.floor(ms / 60000)
  return m < 1 ? '< 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`
}

/** `jetons` : les neufs. `relus` : la conversation relue à chaque réponse. */
interface Mesure { ms: number; jetons: number; relus: number; refus: number }
type Periode = [number, number]
function union(periodes: Periode[]): number {
  let fin = -Infinity
  let ms = 0
  for (const [a, b] of periodes.sort((x, y) => x[0] - y[0])) {
    ms += Math.max(0, b - Math.max(a, fin))
    fin = Math.max(fin, b)
  }
  return ms
}

export function mesures(etat: EtatProjet, faits: readonly Evenement[], maintenant: number) {
  const etapes = new Map<string, Mesure>()
  const phases = new Map<string, Mesure & { chef: number; chefRelus: number }>()
  const periodes = new Map<string, Periode[]>()
  const parPhase = new Map<string, Periode[]>()
  for (const p of etat.phases.keys()) phases.set(p, { ms: 0, refus: 0, jetons: 0, relus: 0, chef: 0, chefRelus: 0 })
  for (const e of etat.etapes.values()) etapes.set(e.id, { ms: 0, jetons: 0, relus: 0, refus: 0 })
  const tours = new Map<string, number>()
  let phase: string | undefined
  function finir(id: string, a: number): void {
    const debut = tours.get(id)
    if (debut === undefined) return
    tours.delete(id)
    const e = etat.etapes.get(etat.fenetres.get(id)?.etapeId ?? '')
    if (!e) return
    const liste = periodes.get(e.id) ?? []
    liste.push([debut, a])
    periodes.set(e.id, liste)
  }
  for (const f of faits) {
    if (f.seq > etat.seq) break
    if (f.type === 'phase.creee') phase = f.phaseId
    const id = f.fenetreId ?? ''
    const fen = etat.fenetres.get(id)
    const m = etapes.get((f.fenetreId ? fen?.etapeId : f.etapeId) ?? '')
    if (f.type === 'controle.rendu' && !f.donnees.conforme && m) m.refus++
    if (fen?.role === 'chef') {
      const p = phases.get(phase ?? '')
      if (f.type === 'jetons.releves' && p) {
        p.chef += f.donnees.nombre
        p.chefRelus += f.donnees.relus ?? 0
      }
      continue
    }
    if (f.type === 'jetons.releves' && m) {
      m.jetons += f.donnees.nombre
      m.relus += f.donnees.relus ?? 0
    }
    if (f.type === 'tour.commence' && !tours.has(id)) tours.set(id, f.a)
    if (f.type === 'tour.fini' || f.type === 'fenetre.fermee' || f.type === 'fenetre.muette') finir(id, f.a)
  }
  for (const id of tours.keys()) finir(id, maintenant)
  for (const e of etat.etapes.values()) {
    const m = etapes.get(e.id)!
    const liste = periodes.get(e.id) ?? []
    m.ms = union(liste)
    const p = phases.get(e.phaseId)!
    p.jetons += m.jetons
    p.relus += m.relus
    p.refus += m.refus
    const ensemble = parPhase.get(e.phaseId) ?? []
    for (const intervalle of liste) ensemble.push(intervalle)
    parPhase.set(e.phaseId, ensemble)
  }
  for (const [id, p] of phases) {
    p.ms = union(parPhase.get(id) ?? [])
    p.jetons += p.chef
    p.relus += p.chefRelus
  }
  return { etapes, phases }
}
