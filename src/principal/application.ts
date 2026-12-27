/**
 * Toute l'app, sans l'écran : elle assemble le journal, les agents, l'écoute et les projets, dans l'ordre
 * qu'il faut pour démarrer, et les défait dans l'ordre inverse.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ABONNEMENTS, commande, type Accord, type ConfigIa, type Outil } from '../adaptateurs/commande.ts'
import { cheminGitBash, gitBashMarche } from '../adaptateurs/git-bash.ts'
import { delierAntigravity, ecrireReglagesClaude, preparerMaisonService, relierAntigravity } from '../adaptateurs/reglages.ts'
import { releverQuotas } from '../adaptateurs/quotas.ts'
import type { Jauge } from '../adaptateurs/suivi.ts'
import type { RefusProjet } from '../partage/contrat.ts'
import type { Evenement } from '../partage/evenements.ts'
import { environnement } from '../terminaux/environnement.ts'
import { trouverProgramme } from '../terminaux/trouver.ts'
import { Agents, type OptionsAgents } from './agents.ts'
import { Chaine } from './chaine.ts'
import { Ecoute, type Interlocuteur } from './ecoute.ts'
import { executer } from './executer.ts'
import { Depot, enNom } from './git.ts'
import { Journal } from './journal.ts'
import { Terminaux, type Processus } from './terminaux.ts'

const WINDOWS = process.platform === 'win32'
const RELEVE_MS = 5 * 60_000
const CALME_MS = 5000

export interface Releve { readonly a: number; readonly jauges: readonly Jauge[] }

/** Range les clés des services. Dans l'app : chiffrées par Windows (safeStorage). */
export interface Coffre {
  lire: (id: string) => string | undefined
  ecrire: (id: string, valeur: string | null) => void
}

/** Au-delà de ce pourcentage, le reste de l'abonnement du chef est pour lui : le travail neuf part vers une autre IA. */
const RESERVE_CHEF = 85

export interface OptionsApplication {
  /** %LOCALAPPDATA%\tdeck2 */
  readonly racine: string
  /** relais.exe livré avec l'app. */
  readonly relaisLivre: string
  /** Dossier de skills livré avec l'app. */
  readonly skillsLivres?: string
  readonly demarrerTerminaux: () => Processus
  readonly coffre: (journal: Journal) => Coffre
  readonly surFaits?: (faits: readonly Evenement[]) => void
  readonly surTexte?: OptionsAgents['surTexte']
  readonly surActivite?: () => void
  readonly surChangement?: () => void
  readonly surErreur?: (e: unknown) => void
  /** Remplacés dans les essais. */
  readonly env?: NodeJS.ProcessEnv
  readonly maisonUtilisateur?: string
  readonly trouver?: (outil: Outil) => string | null
  readonly essai?: OptionsAgents['essai']
}

export class Application {
  readonly #o: OptionsApplication
  readonly journal: Journal
  readonly terminaux: Terminaux
  readonly #chaines = new Map<string, Chaine>()
  #agents!: Agents
  #ecoute!: Ecoute
  #coffre: Coffre
  #sansGitBash = false
  #minuteries: ReturnType<typeof setInterval>[] = []
  readonly #quotas: Map<string, Releve>
  #dernierReleve = 0
  #releves: Promise<void> = Promise.resolve()
  /** Ce qui n'a pas pu se préparer : à montrer dans Paramètres, sans empêcher l'app de démarrer. */
  readonly avertissements: string[] = []
  #fermeture: Promise<void> | null = null

  private constructor(o: OptionsApplication, journal: Journal) {
    this.#o = o
    this.journal = journal
    this.terminaux = new Terminaux(o.demarrerTerminaux)
    this.#coffre = o.coffre(journal)
    this.#quotas = new Map(JSON.parse(journal.reglage('quotas') ?? '[]') as [string, Releve][])
  }

  static async demarrer(o: OptionsApplication): Promise<Application> {
    // Le journal d'abord : s'il est déjà ouvert ou abîmé, rien d'autre ne doit bouger.
    const journal = Journal.ouvrir(path.join(o.racine, 'donnees', 'journal.db'), o.surErreur)
    const app = new Application(o, journal)
    try {
      await app.#preparer()
      return app
    } catch (e) {
      await app.fermer()
      throw e
    }
  }

  async #preparer(): Promise<void> {
    const { racine, surErreur } = this.#o
    this.#essayer('Sauvegarde du jour', () => this.journal.sauvegarder(path.join(racine, 'sauvegardes'), new Date()))
    if (this.#o.surFaits !== undefined) this.journal.abonner(this.#o.surFaits)
    this.journal.constaterArret(Date.now())

    const relais = this.#installerRelais()
    this.#ecoute = await Ecoute.ouvrir((jeton) => (jeton === this.#jetonApprobation ? this.#approbation : this.#agents.interlocuteur(jeton)), surErreur)
    const fichiers = ecrireReglagesClaude(path.join(racine, 'reglages'), this.#ecoute.port)
    if (this.trouver('antigravity') !== null) this.#essayer('Réglages d’Antigravity', () => relierAntigravity(this.#maison, relais))
    if (WINDOWS) {
      const bash = cheminGitBash(this.#env)
      this.#sansGitBash = bash === null || !(await gitBashMarche(bash))
    }

    this.#agents = new Agents({
      terminaux: this.terminaux, journal: this.journal, relais, parRelais: WINDOWS, port: () => this.#ecoute.port,
      trouver: (outil) => this.trouver(outil), accord: () => this.accord, reglagesClaude: () => fichiers, sansGitBash: () => this.#sansGitBash,
      surAlerte: (outil) => outil === 'codex' && this.#noterApprobation(), couleurs: () => (this.journal.reglage('apparence') === 'sombre' ? ['#e9eef3', '#222c36'] : ['#15202b', '#ffffff']), approbation: () => !this.codexApprouve,
      surActivite: () => this.#o.surActivite?.(), surQuotas: (ia, jauges) => this.#noterQuotas(ia, jauges), cle: (id) => this.#coffre.lire(id), maison: (id, projet) => this.#maisonDe(id, projet), parent: this.#env,
      ...definis({ surTexte: this.#o.surTexte, surChangement: this.#o.surChangement, surErreur, essai: this.#o.essai }),
    })
    const retires = this.#retires
    for (const projetId of this.journal.projets()) if (!retires.has(projetId)) this.#relierProjet(projetId)
    for (const c of this.#chaines.values()) await this.#reprendreProjet(c)
    const chaque = (ms: number, travail: () => void): void => {
      const m = setInterval(() => this.#essayer('Surveillance', travail), ms)
      m.unref()
      this.#minuteries.push(m)
    }
    chaque(10_000, () => { for (const c of this.#chaines.values()) c.surveiller() })
    // Même sans agent : les jauges de l’utilisateur restent justes toute la journée. Aucun message ne part vers une IA.
    chaque(RELEVE_MS, () => void this.releverQuotas())
    chaque(3_600_000, () => this.journal.sauvegarder(path.join(racine, 'sauvegardes'), new Date()))
  }

  // ---------- Réglages ----------

  get accord(): Accord {
    const v = this.journal.reglage('accord')
    return v === 'toujours' || v === 'jamais' ? v : 'important'
  }

  reglerAccord(v: Accord): void {
    if (v === this.accord) return
    this.journal.regler('accord', v)
    this.#agents.accordChange()
  }

  /** Les trois abonnements, plus les services ajoutés par l’utilisateur. */
  get ias(): readonly ConfigIa[] {
    return [...ABONNEMENTS, ...this.#services()]
  }
  /** Celles qui peuvent vraiment servir sur ce PC. */
  get iasPretes(): readonly ConfigIa[] {
    const eteintes = this.iasEteintes
    return this.ias.filter((i) => !eteintes.has(i.id) && this.trouver(i.outil) !== null && (i.service === undefined || this.#coffre.lire(i.id) !== undefined))
  }

  /** Coupées dans Paramètres : aucun nouvel agent n'est lancé avec. */
  get iasEteintes(): ReadonlySet<string> {
    return new Set((this.journal.reglage('ias_eteintes') ?? '').split(',').filter((x) => x !== ''))
  }

  // ---------- Première fois ----------

  /** Codex demande à l’utilisateur, une seule fois, d'approuver les alertes de TDeck. Vrai dès que l'une est arrivée. */
  get codexApprouve(): boolean {
    return this.journal.reglage('codex_approuve') === 'oui'
  }

  /** De quoi ouvrir un outil seul, hors de tout projet, pour se connecter ou approuver les alertes. */
  outilSeul(outil: Outil): { programme: string; args: string[]; env: Record<string, string>; dossier: string } | null {
    const programme = this.trouver(outil)
    if (programme === null) return null
    const args = outil === 'codex' ? commande({ ia: ABONNEMENTS[1]!, accord: 'toujours', consigne: '', liaison: { relais: this.relais, port: this.#ecoute.port } }).args : []
    return { programme, args, dossier: this.#maison, env: environnement(this.#env, { TDECK_FENETRE: 'approbation', TDECK_JETON: this.#jetonApprobation, TDECK_PORT: String(this.#ecoute.port) }) }
  }

  readonly #jetonApprobation = randomBytes(24).toString('hex')
  readonly #approbation: Interlocuteur = {
    outils: () => [],
    appeler: () => Promise.resolve({ texte: 'Refusé : aucun projet dans cette fenêtre', refus: true }),
    alerte: (outil) => {
      if (outil === 'codex') this.#noterApprobation()
      return Promise.resolve('{}')
    },
  }
  #noterApprobation(): void {
    if (this.codexApprouve) return
    this.journal.regler('codex_approuve', 'oui')
    this.#o.surChangement?.()
  }

  // ---------- Quotas ----------

  get quotas(): ReadonlyMap<string, Releve> {
    return this.#quotas
  }

  /** Demande à chaque outil ce qu'il lui reste. Sans effet si un relevé date de moins d'une minute. */
  releverQuotas(): Promise<void> {
    if (this.#o.essai !== undefined || Date.now() - this.#dernierReleve < 60_000) return this.#releves
    this.#dernierReleve = Date.now()
    const dossier = path.join(this.#o.racine, 'reglages')
    this.#releves = Promise.all(ABONNEMENTS.map(async (i) => {
      const programme = this.trouver(i.outil)
      if (programme === null || this.iasEteintes.has(i.id)) return
      const jauges = await releverQuotas(i.outil, programme, dossier, environnement(this.#env, {}))
      if (jauges.length > 0 && this.#fermeture === null) this.#noterQuotas(i.id, jauges)
    })).then(() => {})
    return this.#releves
  }

  #noterQuotas(ia: string, jauges: readonly Jauge[]): void {
    this.#quotas.set(ia, { a: Date.now(), jauges })
    this.#agents.noterQuotas(ia, jauges)
    this.journal.regler('quotas', JSON.stringify([...this.#quotas]))
    this.#o.surChangement?.()
  }

  ajouterService(o: { nom: string; adresse: string; modele: string; modeleRapide?: string | undefined; cle: string }): ConfigIa {
    const id = this.#idLibre(enNom(o.nom, 30))
    const ia: ConfigIa = { id, nom: o.nom.trim().slice(0, 40), outil: 'claude', service: { adresse: o.adresse.trim().replace(/\/+$/, ''), modele: o.modele.trim(), ...(o.modeleRapide ? { modeleRapide: o.modeleRapide.trim() } : {}) } }
    this.#coffre.ecrire(id, o.cle)
    this.journal.regler('services', JSON.stringify([...this.#services(), ia]))
    this.#o.surChangement?.()
    return ia
  }

  retirerService(id: string): void {
    this.#coffre.ecrire(id, null)
    this.journal.regler('services', JSON.stringify(this.#services().filter((s) => s.id !== id)))
    this.#o.surChangement?.()
  }

  #services(): ConfigIa[] {
    return JSON.parse(this.journal.reglage('services') ?? '[]') as ConfigIa[]
  }
  #idLibre(voulu: string): string {
    const pris = new Set(this.ias.map((i) => i.id))
    for (let n = 1; ; n++) {
      const id = n === 1 ? voulu : `${voulu}-${n}`
      if (!pris.has(id)) return id
    }
  }

  #maisonDe(id: string, projet: string): string {
    const d = path.join(this.#o.racine, 'services', enNom(id))
    preparerMaisonService(d, projet)
    return d
  }

  trouver(outil: Outil): string | null {
    if (this.#o.trouver !== undefined) return this.#o.trouver(outil)
    return trouverProgramme(outil === 'antigravity' ? 'agy' : outil, this.#env['PATH'] ?? this.#env['Path'] ?? '')
  }
  get #maison(): string {
    return this.#o.maisonUtilisateur ?? os.homedir()
  }
  get #env(): NodeJS.ProcessEnv {
    return this.#o.env ?? process.env
  }

  // ---------- Projets ----------

  get agents(): Agents {
    return this.#agents
  }
  get chaines(): ReadonlyMap<string, Chaine> {
    return this.#chaines
  }
  chaine(projetId: string): Chaine {
    const c = this.#chaines.get(projetId)
    if (c === undefined) throw new Error('Projet inconnu')
    return c
  }

  /** `initialiser` : l’utilisateur accepte que l'app commence un historique Git dans ce dossier. */
  async ajouterProjet(o: { dossier: string; nom?: string | undefined; chef?: string | undefined; preparer?: string | undefined; tester?: string | undefined; initialiser?: boolean | undefined }): Promise<{ projetId: string } | { refus: RefusProjet }> {
    const dossier = path.resolve(o.dossier)
    if ([...this.#chaines.values()].some((c) => memeChemin(c.etat.projet!.dossier, dossier))) return { refus: 'deja_ajoute' }
    let x = await Depot.examiner(dossier)
    if ('refus' in x && (x.refus === 'sans_git' || x.refus === 'sans_commit') && o.initialiser) {
      await Depot.initialiser(dossier)
      x = await Depot.examiner(dossier)
    }
    if ('refus' in x) return x
    const ancien = this.journal.projets().find((id) => this.#retires.has(id) && memeChemin(this.journal.etat(id).projet!.dossier, dossier))
    const avant = ancien === undefined ? null : this.journal.etat(ancien).projet
    const projetId = ancien ?? randomUUID()
    this.journal.ajouter([{
      id: randomUUID(), a: Date.now(), projetId, type: 'projet.cree', acteur: 'toi', source: 'toi',
      donnees: { nom: o.nom?.trim() || (avant?.nom ?? path.basename(dossier)), dossier, branche: x.branche, chef: o.chef ?? this.iasPretes[0]?.id ?? 'claude', ...definis({ preparer: vide(o.preparer) ?? avant?.preparer, tester: vide(o.tester) ?? avant?.tester }) },
    }])
    this.#relierProjet(projetId)
    if (ancien !== undefined) {
      this.journal.regler('projets_retires', JSON.stringify([...this.#retires].filter((id) => id !== ancien)))
      await this.#reprendreProjet(this.chaine(ancien))
    }
    return { projetId }
  }

  /** Un projet abîmé ou déplacé n'empêche ni l'app ni les autres projets de s'ouvrir. */
  async #reprendreProjet(c: Chaine): Promise<void> {
    const { nom, dossier } = c.etat.projet!
    try {
      if (!existsSync(dossier)) throw new Error(`dossier introuvable, ${dossier}`)
      await c.reprendre()
      c.apresRedemarrage()
    } catch (e) {
      this.#o.surErreur?.(e)
      this.avertissements.push(`${nom} : ${(e as Error).message}`)
    }
  }

  get #retires(): ReadonlySet<string> {
    return new Set(JSON.parse(this.journal.reglage('projets_retires') ?? '[]') as string[])
  }

  /** Retire un projet de la liste. Rien n'est effacé : ajouter le même dossier le ramène avec son historique. */
  async retirerProjet(projetId: string): Promise<void> {
    const c = this.chaine(projetId)
    const { nom } = c.etat.projet!
    // Noté d'abord : si l'app s'arrête au milieu, le projet ne revient pas.
    this.journal.regler('projets_retires', JSON.stringify([...this.#retires, projetId]))
    this.#chaines.delete(projetId)
    await c.suspendre(CALME_MS)
    this.avertissements.splice(0, Infinity, ...this.avertissements.filter((a) => !a.startsWith(`${nom} : `)))
  }

  #sansQuota(ia: string): boolean {
    return this.#entamee(ia, 99)
  }
  #entamee(ia: string, seuil: number): boolean {
    return (this.#quotas.get(ia)?.jauges ?? []).some((j) => j.fenetre !== 'autre' && j.utilise >= seuil && j.jusqua !== null && j.jusqua > Date.now())
  }

  /** Ce que le chef lit dans lire_projet pour répartir : l'état des quotas, et le choix fait par l’utilisateur dans « Mieux répartir ». */
  #conseil(): string | null {
    const pretes = this.iasPretes
    const quotas = pretes.flatMap((i) => {
      const r = this.#quotas.get(i.id)
      const j = r?.jauges.find((x) => x.fenetre === '5h')
      return r === undefined || j === undefined || Date.now() - r.a > 3_600_000 ? [] : [`${i.id} ${j.jusqua !== null && j.jusqua < Date.now() ? 0 : Math.round(j.utilise)} %`]
    })
    const ia = pretes.find((i) => i.id === this.journal.reglage('preference'))
    const lignes = [
      ...(quotas.length > 1 ? [`Quota déjà utilisé sur 5 heures : ${quotas.join(', ')}. Répartis en conséquence.`] : []),
      ...(ia === undefined ? [] : [`L’utilisateur préfère que les prochaines recherches et vérifications partent chez ${ia.id}.`]),
    ]
    return lignes.length === 0 ? null : lignes.join('\n')
  }

  #relierProjet(projetId: string): void {
    const p = this.journal.etat(projetId).projet
    if (p === null) return
    // Un nom court et unique : Windows limite la longueur des chemins.
    const travail = path.join(this.#o.racine, 'travail', `${enNom(p.nom, 16)}-${createHash('sha1').update(projetId).digest('hex').slice(0, 6)}`)
    const chaine: Chaine = new Chaine({
      journal: this.journal, projetId, depot: new Depot(p.dossier, p.branche, travail), ias: () => this.iasPretes, accord: () => this.accord, conseil: () => this.#conseil(), sansQuota: (ia) => this.#sansQuota(ia), enReserve: (ia) => this.#entamee(ia, RESERVE_CHEF),
      executer: (commande, dossier, delai) => executer(commande, dossier, delai, WINDOWS ? this.relais : null, this.#env),
      ...definis({ skillsLivres: this.#o.skillsLivres, surErreur: this.#o.surErreur }),
      lanceur: this.#agents.lanceur(() => chaine),
    })
    this.#chaines.set(projetId, chaine)
  }

  // ---------- Fin ----------

  /** Nombre d'agents en plein travail : à dire à l’utilisateur avant de quitter. */
  get enTravail(): number {
    return [...this.#chaines.values()].reduce((n, c) => n + [...c.etat.fenetres.values()].filter((f) => f.ouverte && f.tour !== null).length, 0)
  }

  get seFerme(): boolean {
    return this.#fermeture !== null
  }

  /** Ferme tout. Les fenêtres passeront à « Interrompu » au prochain démarrage, avec « Reprendre ». */
  fermer(): Promise<void> {
    this.#fermeture ??= (async () => {
      for (const m of this.#minuteries) clearInterval(m)
      await (this.#agents as Agents | undefined)?.toutFermer()
      // Un enregistrement ou une fusion en cours finit, plutôt que d'être repris au prochain démarrage.
      for (const limite = Date.now() + CALME_MS; [...this.#chaines.values()].some((c) => c.occupee) && Date.now() < limite;) await new Promise((ok) => setTimeout(ok, 50))
      for (const c of this.#chaines.values()) c.arreter()
      await this.terminaux.fermer()
      ;(this.#ecoute as Ecoute | undefined)?.fermer()
      // Hors de TDeck, l'Antigravity de l’utilisateur redevient exactement comme avant.
      if (this.trouver('antigravity') !== null) this.#essayer('Réglages d’Antigravity', () => delierAntigravity(this.#maison))
      this.journal.fermer()
    })()
    return this.#fermeture
  }

  // ---------- Le relais ----------

  get relais(): string {
    return path.join(this.#o.racine, 'relais', WINDOWS ? 'relais.exe' : 'relais')
  }

  /**
   * Emplacement fixe, hors du dossier de l'app : s'il bougeait à chaque mise à jour, Codex redemanderait
   * d'approuver les alertes. L'ancien peut encore servir à un outil : on l'écarte au lieu de l'écraser.
   */
  #installerRelais(): string {
    const cible = this.relais
    const { relaisLivre } = this.#o
    if (existsSync(cible) && statSync(cible).size === statSync(relaisLivre).size && readFileSync(cible).equals(readFileSync(relaisLivre))) return cible
    mkdirSync(path.dirname(cible), { recursive: true })
    copyFileSync(relaisLivre, `${cible}.neuf`)
    chmodSync(`${cible}.neuf`, 0o755)
    if (existsSync(cible)) renameSync(cible, `${cible}.${Date.now()}.vieux`)
    renameSync(`${cible}.neuf`, cible)
    return cible
  }

  #essayer(nom: string, travail: () => void): void {
    try {
      travail()
    } catch (e) {
      this.#o.surErreur?.(e)
      const texte = `${nom} : ${(e as Error).message}`
      if (!this.avertissements.includes(texte)) this.avertissements.push(texte)
    }
  }
}

/** Enlève les valeurs absentes : TypeScript distingue « absent » de « indéfini ». */
function definis<T extends object>(o: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as never
}
const vide = (t: string | undefined): string | undefined => (t?.trim() ? t.trim() : undefined)
const memeChemin = (a: string, b: string): boolean => (WINDOWS ? a.toLowerCase() === b.toLowerCase() : a === b)
