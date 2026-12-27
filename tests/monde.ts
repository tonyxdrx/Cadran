/** Un faux monde pour la chaîne : un dépôt en mémoire et des agents simulés, pour jouer des milliers de projets. */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Accord, ConfigIa } from '../src/adaptateurs/commande.ts'
import { Chaine, type DepotChaine, type Lancement } from '../src/principal/chaine.ts'
import type { Examen, ResultatAnnulation, ResultatFusion } from '../src/principal/git.ts'
import { Journal } from '../src/principal/journal.ts'
import { sha } from './aide.ts'

export const IAS: ConfigIa[] = [{ id: 'claude', nom: 'Claude', outil: 'claude' }, { id: 'codex', nom: 'Codex', outil: 'codex' }, { id: 'antigravity', nom: 'Antigravity', outil: 'antigravity' }]

export class FauxDepot implements DepotChaine {
  readonly principale = 'main'
  readonly base: string
  readonly modifies = new Map<string, Set<string>>()
  readonly #tetes = new Map<string, string>()
  readonly #fichiers = new Map<string, string[]>()
  readonly fusionnes = new Set<string>([sha('depart')])
  readonly gardes = new Set<string>()
  suspects: string[] = []
  illisibles: string[] = []
  conflits: string[] = []
  refus: string | null = null
  /** Prochains résultats de fusion ; ensuite, tout passe. */
  resultats: (ResultatFusion | Error)[] = []
  annulations: ResultatAnnulation[] = []
  n = 0

  constructor(base: string) {
    this.base = base
  }
  #dossier(nom: string, tete: string): string {
    const d = path.join(this.base, nom.slice(1))
    mkdirSync(d, { recursive: true })
    this.#tetes.set(d, tete)
    this.modifies.set(d, new Set())
    return d
  }
  async ouvrirRealisation(_etape: string, nom: string) {
    return { dossier: this.#dossier(nom, sha('depart')), branche: `tdeck/${nom.slice(1)}` }
  }
  async ouvrirControle(nom: string, commit: string) {
    return this.#dossier(nom, commit)
  }
  async replacer(dossier: string, commit: string) {
    this.#tetes.set(dossier, commit)
  }
  async tete(dossier: string) {
    return this.#tetes.get(dossier) ?? sha('depart')
  }
  async tetePrincipale() {
    return sha('depart')
  }
  async dansLaPrincipale(commit: string) {
    return this.fusionnes.has(commit)
  }
  async examiner(dossier: string): Promise<Examen> {
    return { modifies: [...(this.modifies.get(dossier) ?? [])], suspects: this.suspects, illisibles: this.illisibles, conflits: this.conflits }
  }
  async enregistrer(dossier: string, o: { operation: string }) {
    const { ErreurGit } = await import('../src/principal/git.ts')
    if (this.refus !== null) throw new ErreurGit(['commit'], this.refus)
    const m = this.modifies.get(dossier)!
    if (m.size === 0) {
      const t = await this.tete(dossier)
      return this.fusionnes.has(t) ? null : t
    }
    const commit = sha(o.operation)
    this.#fichiers.set(commit, [...m])
    m.clear()
    this.#tetes.set(dossier, commit)
    return commit
  }
  async fichiers(commit: string) {
    return this.#fichiers.get(commit) ?? []
  }
  async fusionner(o: Parameters<DepotChaine['fusionner']>[0]): Promise<ResultatFusion> {
    const r = this.resultats.shift()
    if (r instanceof Error) throw r
    if (r !== undefined && r.etat !== 'fusionnee') return r
    const commit = sha(`m${o.operation}`)
    if (o.dejaTestee === undefined) o.noter(commit, 'reussi')
    this.fusionnes.add(o.source).add(commit)
    return { etat: 'fusionnee', commit, test: 'reussi' }
  }
  async apporterPrincipale() {
    return ['a.ts']
  }
  async annuler(fusion: string): Promise<ResultatAnnulation> {
    const r = this.annulations.shift()
    if (r !== undefined) return r
    const commit = sha(`annule${fusion}`)
    this.fusionnes.add(commit)
    return { etat: 'annulee', commit }
  }
  async changements() {
    return { fichiers: [], texte: '', coupe: false }
  }
  async retirer(dossier: string, archiver = false) {
    if (archiver) this.modifies.get(dossier)?.clear()
    if ((this.modifies.get(dossier)?.size ?? 0) > 0) {
      this.gardes.add(dossier)
      return false
    }
    rmSync(dossier, { recursive: true, force: true })
    return true
  }
}

export class Monde {
  readonly dossier = mkdtempSync(path.join(tmpdir(), 'chaine-'))
  journal = Journal.ouvrir(path.join(this.dossier, 'j.db'))
  readonly depot = new FauxDepot(path.join(this.dossier, 'travail'))
  readonly lances: Lancement[] = []
  readonly fermes: string[] = []
  readonly erreurs: unknown[] = []
  readonly reveils: string[] = []
  readonly relances: string[] = []
  readonly vides = new Set<string>()
  readonly reserve = new Set<string>()
  accord: Accord = 'important'
  a = 1_000_000
  chaine: Chaine

  constructor() {
    mkdirSync(path.join(this.dossier, 'projet'))
    this.journal.ajouter([{ id: 'p', a: this.a, projetId: 'p', type: 'projet.cree', acteur: 'toi', source: 'toi', donnees: { nom: 'Essai', dossier: path.join(this.dossier, 'projet'), branche: 'main', chef: 'claude' } }])
    this.chaine = this.#nouvelle()
  }
  #nouvelle(): Chaine {
    return new Chaine({
      journal: this.journal, depot: this.depot, projetId: 'p', ias: () => IAS, sansQuota: (ia) => this.vides.has(ia), enReserve: (ia) => this.reserve.has(ia), accord: () => this.accord, maintenant: () => this.a,
      executer: async () => ({ code: 0, sortie: '', delaiDepasse: false }), surErreur: (e) => this.erreurs.push(e),
      lanceur: { lancer: (l) => void this.lances.push(l), fermer: async (id) => (this.fermes.push(id), true), reveiller: (id) => void this.reveils.push(id), relancer: (id) => void this.relances.push(id) },
    })
  }
  /** L'app s'arrête d'un coup, puis revient. */
  redemarrer(): void {
    this.chaine.arreter()
    this.journal.fermer()
    this.journal = Journal.ouvrir(path.join(this.dossier, 'j.db'))
    this.journal.constaterArret(this.a)
    this.chaine = this.#nouvelle()
  }
  fermer(): void {
    this.chaine.arreter()
    this.journal.fermer()
    rmSync(this.dossier, { recursive: true, force: true })
  }

  id(nom: string): string {
    return [...this.chaine.etat.fenetres.values()].find((f) => f.nom === nom)!.id
  }
  etape(code: string) {
    return [...this.chaine.etat.etapes.values()].find((e) => e.code === code)!
  }
  demande() {
    return [...this.chaine.etat.demandes.values()].at(-1)
  }
  /** Un agent appelle un outil, et reçoit bien la réponse. */
  async dire(nom: string, outil: string, a: Record<string, unknown> = {}): Promise<string> {
    const r = await this.chaine.appeler(this.id(nom), outil, a)
    r.apresEnvoi?.()
    return r.texte
  }
  nonLus(nom: string): string[] {
    return this.journal.messagesNonLus(this.id(nom)).map((m) => m.sujet)
  }
  modifier(nom: string, ...fichiers: string[]): void {
    const d = this.chaine.etat.fenetres.get(this.id(nom))!.dossier
    for (const f of fichiers) this.depot.modifies.get(d)!.add(f)
  }
  /** Laisse finir ce que l'app fait en arrière-plan. */
  async calme(): Promise<void> {
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r))
  }
  passer(ms: number): void {
    this.a += ms
  }
}
