/**
 * Un dossier Git par agent (§8.7). C'est l'app qui enregistre et fusionne, jamais l'agent.
 *
 * Trois règles :
 *  - ne jamais effacer un travail qui n'est enregistré nulle part ;
 *  - ne jamais toucher aux fichiers que l'utilisateur a modifiés ;
 *  - chaque opération porte un numéro, écrit dans le commit : après une coupure, on sait si elle a eu lieu.
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, lstat, open, readdir, rmdir, unlink, mkdir, rename, rm, stat, chmod } from 'node:fs/promises'
import type { Changements } from '../partage/contrat.ts'
import path from 'node:path'

export class ErreurGit extends Error {
  readonly detail: string
  constructor(args: readonly string[], detail: string) {
    super(`git ${args.find((a) => !a.startsWith('-')) ?? ''} : ${detail.trim().slice(0, 600)}`)
    this.name = 'ErreurGit'
    this.detail = detail
  }
}

/** Dossier d'agent vérifié et écarté, qui n'attend plus que d'être effacé. */
const A_EFFACER = '.a-effacer'

/** `.env`, `.env.local`, `config.local.json`… */
const REGLAGE_LOCAL = /(^|\/)(\.env(\.[^/]*)?|[^/]+\.local(\.[^/]+)?)$/i

/** Dossier des fichiers temporaires d'un agent : deux agents en parallèle ne se marchent pas dessus. */
export const dossierTemporaire = (dossier: string): string => path.join(path.dirname(dossier), '_tmp', path.basename(dossier))

const REGLES = ['-c', 'core.longpaths=true', '-c', 'core.quotepath=false', '-c', 'gc.auto=0', '-c', 'advice.detachedHead=false']

export function git(dossier: string, args: readonly string[], options: { env?: Record<string, string>; delai?: number; entree?: string } = {}): Promise<string> {
  return new Promise((ok, non) => {
    const p = execFile(
      'git', [...REGLES, ...args],
      { cwd: dossier, maxBuffer: 64 << 20, windowsHide: true, timeout: options.delai ?? 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_EDITOR: 'true', LC_ALL: 'C', ...options.env } },
      (e, sortie, erreurs) => (e ? non(new ErreurGit(args, erreurs || sortie || e.message)) : ok(sortie)),
    )
    // Git peut s'arrêter avant d'avoir tout lu : son erreur à lui arrive juste au-dessus.
    p.stdin?.on('error', () => {})
    if (options.entree !== undefined) p.stdin?.end(options.entree)
  })
}
const ligne = async (dossier: string, args: readonly string[]): Promise<string> => (await git(dossier, args)).trim()
const reussit = (dossier: string, args: readonly string[]): Promise<boolean> => git(dossier, args).then(() => true, () => false)

/** « P9-1 Liens et services » → « p9-1-liens-et-services » : Git refuse les espaces, Windows certains signes. */
export function enNom(texte: string, max = 40): string {
  const net = texte.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, max).replace(/^-+|-+$/g, '')
  return net === '' ? 'etape' : net
}

export interface Examen {
  /** Fichiers modifiés, ajoutés ou retirés depuis le dernier enregistrement. */
  readonly modifies: readonly string[]
  readonly suspects: readonly string[]
  readonly illisibles: readonly string[]
  /** Marques de conflit laissées dans un fichier. */
  readonly conflits: readonly string[]
}

const NOM_SUSPECT = /(^|\/)(\.env(\.(?!example$|sample$|template$|dist$)[^/]*)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|pfx|p12|kdbx|jks)|credentials(\.json)?|\.npmrc|\.netrc)$/i
const CLE_SUSPECTE = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}|\bgh[pousr]_[A-Za-z0-9]{30,}|\bAKIA[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{30,}/
const TAILLE_SUSPECTE = 10 << 20
const DIFF_MAX = 200_000
const VERROU_MAX_MS = 30_000

export type ResultatFusion =
  | { readonly etat: 'fusionnee'; readonly commit: string; readonly test: 'reussi' | 'sans_test' }
  | { readonly etat: 'conflit'; readonly fichiers: readonly string[] }
  | { readonly etat: 'tests' | 'delai'; readonly sortie: string }
  | { readonly etat: 'main_a_bouge' }
  | { readonly etat: 'fichiers_de_tony'; readonly fichiers: readonly string[] }

export type ResultatAnnulation = { readonly etat: 'annulee'; readonly commit: string } | Extract<ResultatFusion, { etat: 'conflit' | 'main_a_bouge' | 'fichiers_de_tony' }>

export interface ResultatCommande {
  readonly code: number | null
  readonly sortie: string
  readonly delaiDepasse: boolean
}

export class Depot {
  /** Le dossier de l'utilisateur. */
  readonly projet: string
  /** La branche qui reçoit les fusions : celle où était l'utilisateur en ajoutant le projet. */
  readonly principale: string
  /** Où vivent les dossiers des agents. Hors du projet, avec des noms courts. */
  readonly travail: string

  constructor(projet: string, principale: string, travail: string) {
    this.projet = projet
    this.principale = principale
    this.travail = travail
  }

  /** Vérifie qu'un dossier peut servir de projet. Rend la branche, ou la raison du refus. */
  static async examiner(dossier: string): Promise<{ branche: string } | { refus: 'absent' | 'sans_git' | 'sans_commit' | 'pas_racine' | 'sans_branche' | 'sous_modules' }> {
    if (!existsSync(dossier)) return { refus: 'absent' }
    if (!(await reussit(dossier, ['rev-parse', '--git-dir']))) return { refus: 'sans_git' }
    if ((await ligne(dossier, ['rev-parse', '--show-prefix'])) !== '') return { refus: 'pas_racine' }
    if (!(await reussit(dossier, ['rev-parse', '--verify', 'HEAD']))) return { refus: 'sans_commit' }
    if (existsSync(path.join(dossier, '.gitmodules'))) return { refus: 'sous_modules' }
    const branche = await ligne(dossier, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')
    return branche === '' ? { refus: 'sans_branche' } : { branche }
  }

  /** Commence un historique Git dans un dossier qui n'en a pas. */
  static async initialiser(dossier: string): Promise<void> {
    if (!(await reussit(dossier, ['rev-parse', '--git-dir']))) await git(dossier, ['init', '-q', '-b', 'main'])
    await git(dossier, ['add', '-A'])
    await git(dossier, [...(await identite(dossier)), 'commit', '-q', '--allow-empty', '-m', 'Point de départ'])
  }

  dossierDe(nom: string): string {
    return path.join(this.travail, enNom(nom, 30))
  }

  /** Dossier et branche d'un agent qui réalise, au départ de la branche principale. */
  async ouvrirRealisation(etape: string, nom: string): Promise<{ dossier: string; branche: string }> {
    const branche = `tdeck/${enNom(etape, 30)}-${enNom(nom, 20)}`
    const dossier = this.dossierDe(nom)
    await mkdir(this.travail, { recursive: true })
    await git(this.projet, ['worktree', 'prune'])
    await git(this.projet, ['worktree', 'add', '-q', '-b', branche, dossier, `refs/heads/${this.principale}`])
    await this.#copierReglages(dossier)
    return { dossier, branche }
  }

  /** Dossier d'un contrôleur, posé sur le commit à contrôler. */
  async ouvrirControle(nom: string, commit: string): Promise<string> {
    const dossier = this.dossierDe(nom)
    await mkdir(this.travail, { recursive: true })
    await git(this.projet, ['worktree', 'prune'])
    await git(this.projet, ['worktree', 'add', '-q', '--detach', dossier, commit])
    await this.#copierReglages(dossier)
    return dossier
  }

  /**
   * Les `.env` et réglages locaux que Git ignore manquent dans une copie neuve : le projet n'y démarrerait pas.
   * Seulement ceux qui sont ignorés : un autre partirait dans un commit.
   */
  async #copierReglages(dossier: string): Promise<void> {
    const ignores = separer(await git(this.projet, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']).catch(() => ''))
    for (const f of ignores.filter((x) => REGLAGE_LOCAL.test(x)).slice(0, 50)) {
      const [de, vers] = [path.join(this.projet, f), path.join(dossier, f)]
      const infos = await lstat(de).catch(() => null)
      if (infos === null || !infos.isFile() || infos.size > 1 << 20 || existsSync(vers) || !existsSync(path.dirname(vers))) continue
      await copyFile(de, vers).catch(() => {})
    }
  }

  /** Repose un contrôleur sur un nouveau commit. Ce qu'il a pu écrire est mis de côté, jamais perdu. */
  async replacer(dossier: string, commit: string): Promise<void> {
    if ((await ligne(dossier, ['status', '--porcelain'])) !== '') await git(dossier, [...(await identite(dossier)), 'stash', 'push', '-q', '-u', '-m', 'TDeck : notes du contrôle'])
    await git(dossier, ['checkout', '-q', '--detach', commit])
  }

  tete(dossier: string): Promise<string> {
    return ligne(dossier, ['rev-parse', 'HEAD'])
  }

  tetePrincipale(): Promise<string> {
    return ligne(this.projet, ['rev-parse', `refs/heads/${this.principale}`])
  }

  /** Regarde ce qu'un agent a changé, avant de l'enregistrer. */
  async examiner(dossier: string): Promise<Examen> {
    const modifies = (await etatFichiers(dossier)).filter((f) => !f.fichier.endsWith('/'))
    const suspects: string[] = []
    const illisibles: string[] = []
    const conflits: string[] = []
    for (const { fichier, efface } of modifies) {
      if (efface) continue
      const complet = path.join(dossier, fichier)
      const infos = await lstat(complet).catch(() => null)
      if (infos === null) {
        illisibles.push(fichier)
        continue
      }
      if (!infos.isFile()) continue
      if (NOM_SUSPECT.test(fichier) || infos.size > TAILLE_SUSPECTE) suspects.push(fichier)
      // Le début suffit pour une clé ; un fichier illisible ferait échouer tout l'enregistrement.
      const debut = await lireDebut(complet, 2 << 20).catch(() => null)
      if (debut === null) illisibles.push(fichier)
      else {
        if (!suspects.includes(fichier) && CLE_SUSPECTE.test(debut)) suspects.push(fichier)
        if (/^<{7} [\s\S]*^={7}$[\s\S]*^>{7} /m.test(debut.replaceAll('\r\n', '\n'))) conflits.push(fichier)
      }
    }
    return { modifies: modifies.map((f) => f.fichier), suspects, illisibles, conflits }
  }

  /**
   * Enregistre tout le dossier d'un agent. Rend son commit, ou `null` s'il n'a rien changé depuis le départ.
   * Rappelée après une coupure avec la même opération, elle ne fait rien de plus.
   */
  async enregistrer(dossier: string, o: { operation: string; auteur: string; message: string; sauf?: readonly string[] }): Promise<string | null> {
    await this.leverVerrous(dossier)
    const base = await this.#base(dossier)
    const fait = await ligne(dossier, ['log', '-1', '--format=%H', `--grep=^TDeck-Operation: ${o.operation}$`, `${base}..HEAD`])
    if (fait !== '') return fait
    const sauf = (o.sauf ?? []).map((f) => `:(exclude,literal)${f}`)
    await git(dossier, ['add', '-A', '--', '.', ...sauf])
    const nouveau = !(await reussit(dossier, ['diff', '--cached', '--quiet'])) || existsSync(path.join(await this.#dossierGit(dossier), 'MERGE_HEAD'))
    if (nouveau) {
      const nom = o.auteur.replace(/[<>\n]/g, '')
      await git(dossier, ['-c', `user.name=${nom}`, '-c', `user.email=${enNom(nom.split(' ')[0]!)}@tdeck.local`, '-c', 'commit.gpgsign=false', 'commit', '-q', '-F', '-'], {
        entree: `${o.message}\n\nTDeck-Operation: ${o.operation}\n`, delai: 600_000,
      })
    }
    const tete = await this.tete(dossier)
    return tete === base ? null : tete
  }

  /** Fichiers touchés par un travail, par rapport à la branche principale. */
  async fichiers(commit: string): Promise<string[]> {
    return separer(await git(this.projet, ['diff', '--name-only', '-z', `refs/heads/${this.principale}...${commit}`]))
  }

  /** Vrai si ce commit est déjà dans la branche principale. */
  dansLaPrincipale(commit: string): Promise<boolean> {
    return reussit(this.projet, ['merge-base', '--is-ancestor', commit, `refs/heads/${this.principale}`])
  }

  /**
   * Fusionne un travail contrôlé. Tout se prépare dans un dossier à part ; la branche principale et le
   * dossier de l'utilisateur n'avancent qu'à la fin, d'un coup. `noter` est appelée une fois les tests passés, avant ce geste.
   */
  async fusionner(o: {
    operation: string
    source: string
    message: string
    /** Résultat déjà noté avant une coupure : on ne refait que le dernier geste. */
    dejaTestee?: { commit: string; resultat: 'reussi' | 'sans_test' }
    preparer?: (dossier: string) => Promise<ResultatCommande>
    tester?: (dossier: string) => Promise<ResultatCommande>
    noter: (commit: string, resultat: 'reussi' | 'sans_test') => void
  }): Promise<ResultatFusion> {
    await this.leverVerrous(this.projet)
    let prete = o.dejaTestee
    if (prete === undefined) {
      const integration = path.join(this.travail, '_integration')
      await this.#placerIntegration(integration)
      const fusion = await git(integration, [...(await identite(this.projet)), '-c', 'commit.gpgsign=false', 'merge', '-q', '--no-ff', '-m', `${o.message}\n\nTDeck-Operation: ${o.operation}`, o.source]).then(() => null, (e: ErreurGit) => e)
      if (fusion !== null) {
        const fichiers = separer(await git(integration, ['diff', '--name-only', '--diff-filter=U', '-z']))
        await git(integration, ['merge', '--abort']).catch(() => {})
        if (fichiers.length === 0) throw fusion
        return { etat: 'conflit', fichiers }
      }
      for (const etape of [o.preparer, o.tester]) {
        const r = await etape?.(integration)
        if (r?.delaiDepasse) return { etat: 'delai', sortie: r.sortie }
        if (r !== undefined && r.code !== 0) return { etat: 'tests', sortie: r.sortie }
      }
      prete = { commit: await this.tete(integration), resultat: o.tester === undefined ? 'sans_test' : 'reussi' }
      o.noter(prete.commit, prete.resultat)
    }
    const avance = await this.#avancer(prete.commit)
    return avance ?? { etat: 'fusionnee', commit: prete.commit, test: prete.resultat }
  }

  /** Défait une fusion par un nouveau commit : rien n'est effacé de l'historique. En cas de conflit, rien ne bouge. */
  async annuler(fusion: string, message: string): Promise<ResultatAnnulation> {
    await this.leverVerrous(this.projet)
    // Déjà faite juste avant une coupure : on ne la défait pas deux fois.
    const faite = await ligne(this.projet, ['log', '-1', '--format=%H', `--grep=^TDeck-Annule: ${fusion}$`, `${fusion}..refs/heads/${this.principale}`])
    if (faite !== '') return { etat: 'annulee', commit: faite }
    const integration = path.join(this.travail, '_integration')
    await this.#placerIntegration(integration)
    const e = await git(integration, ['revert', '--no-commit', '-m', '1', fusion]).then(() => null, (x: ErreurGit) => x)
    if (e !== null) {
      const fichiers = separer(await git(integration, ['diff', '--name-only', '--diff-filter=U', '-z']))
      await git(integration, ['revert', '--abort']).catch(() => {})
      if (fichiers.length === 0) throw e
      return { etat: 'conflit', fichiers }
    }
    await git(integration, [...(await identite(this.projet)), '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-F', '-'], { entree: `${message}\n\nTDeck-Annule: ${fusion}\n` })
    const commit = await this.tete(integration)
    return ((await this.#avancer(commit)) as ResultatAnnulation | null) ?? { etat: 'annulee', commit }
  }

  /** Ce qu'une étape change : sa fusion, son dernier rendu, ou ce que l'agent est en train d'écrire. */
  async changements(o: { fusion: string } | { rendu: string } | { dossier: string }): Promise<Changements> {
    const dossier = 'dossier' in o ? o.dossier : this.projet
    const entre = 'fusion' in o ? [`${o.fusion}^1`, o.fusion] : 'rendu' in o ? [`refs/heads/${this.principale}...${o.rendu}`] : [await this.#base(dossier)]
    // Sans prendre de verrou : l'agent peut être en train d'utiliser Git.
    const diff = (...options: string[]): Promise<string> => git(dossier, ['--no-optional-locks', 'diff', '--no-ext-diff', '--no-color', '--no-renames', ...options, ...entre, '--'])
    const nombre = (x: string): number | null => (x === '-' ? null : Number(x))
    const fichiers = separer(await diff('--numstat', '-z')).map((l) => { const [plus, moins, ...nom] = l.split('\t'); return { nom: nom.join('\t'), plus: nombre(plus!), moins: nombre(moins!) } })
    if ('dossier' in o) for (const nom of separer(await git(dossier, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z']))) fichiers.push({ nom, plus: null, moins: null })
    const texte = await diff()
    return { fichiers, texte: texte.slice(0, DIFF_MAX), coupe: texte.length > DIFF_MAX }
  }

  /** Apporte la branche principale dans le dossier d'un agent, conflits compris : à lui de les régler. */
  async apporterPrincipale(dossier: string): Promise<string[]> {
    await this.leverVerrous(dossier)
    if (existsSync(path.join(await this.#dossierGit(dossier), 'MERGE_HEAD'))) return separer(await git(dossier, ['diff', '--name-only', '--diff-filter=U', '-z']))
    const e = await git(dossier, [...(await identite(this.projet)), '-c', 'commit.gpgsign=false', 'merge', '-q', '--no-ff', '-m', `Reprend ${this.principale}`, `refs/heads/${this.principale}`]).then(() => null, (x: ErreurGit) => x)
    if (e === null) return []
    const fichiers = separer(await git(dossier, ['diff', '--name-only', '--diff-filter=U', '-z']))
    if (fichiers.length === 0) throw e
    return fichiers
  }

  /**
   * Retire le dossier d'un agent. Faux si un travail non enregistré ou non fusionné s'y trouve : il est gardé.
   * `archiver` : ce travail est d'abord enregistré dans sa branche, qui reste.
   * Les liens sont retirés sans être suivis : des utilisateurs ont perdu leur `node_modules` d'origine ainsi.
   */
  async retirer(dossier: string, archiver = false): Promise<boolean> {
    if (!path.resolve(dossier).startsWith(path.resolve(this.travail) + path.sep)) throw new Error(`Hors du dossier de travail : ${dossier}`)
    let branche = ''
    let garder = false
    if (existsSync(dossier)) {
      branche = await ligne(dossier, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')
      if (archiver) {
        // Étape retirée : son travail reste dans sa branche, le dossier peut partir.
        const examen = await this.examiner(dossier)
        if (!branche.startsWith('tdeck/') || examen.suspects.length > 0 || examen.illisibles.length > 0) return false
        await this.enregistrer(dossier, { operation: `archive:${path.basename(dossier)}:${Date.now()}`, auteur: 'TDeck', message: 'Travail gardé d’une étape retirée' })
      }
      if ((await etatFichiers(dossier)).length > 0) return false
      const fusionne = await this.dansLaPrincipale(await this.tete(dossier))
      if (!fusionne && !archiver) return false
      if (!fusionne) garder = true
      // Écarté d'un bloc avant d'être vidé : si Windows refuse, parce qu'un programme y est encore, il reste entier.
      const ecarte = `${dossier}.${Date.now()}${A_EFFACER}`
      // Un programme qui vient de s'arrêter, ou l'antivirus, peut le tenir encore un instant.
      for (let essai = 1; ; essai++) {
        try {
          await rename(dossier, ecarte)
          break
        } catch (e) {
          if (!OCCUPE.has((e as NodeJS.ErrnoException).code ?? '')) throw e
          if (essai >= 6) return false
          await new Promise((r) => setTimeout(r, 150 * essai))
        }
      }
    }
    await effacer(dossierTemporaire(dossier)).catch(() => {})
    // Ce qui n'a pas pu s'effacer une fois le sera la suivante.
    for (const nom of await readdir(this.travail).catch(() => [])) if (nom.endsWith(A_EFFACER)) await effacer(path.join(this.travail, nom)).catch(() => {})
    await git(this.projet, ['worktree', 'prune'])
    // Seulement une branche créée par l'app.
    if (branche.startsWith('tdeck/') && !garder) await git(this.projet, ['branch', '-q', '-D', branche]).catch(() => {})
    return true
  }

  /**
   * Un Git tué laisse son verrou, et plus rien ne marche ensuite. Un verrou récent peut être celui de l'utilisateur,
   * dans son propre terminal : on lui laisse 30 s pour partir seul.
   */
  async leverVerrous(dossier: string): Promise<void> {
    const prive = await this.#dossierGit(dossier)
    const commun = path.resolve(dossier, await ligne(dossier, ['rev-parse', '--git-common-dir']))
    const verrous = [
      ...['index', 'HEAD', 'ORIG_HEAD', 'MERGE_HEAD'].map((v) => path.join(prive, `${v}.lock`)),
      ...['packed-refs', 'config', `refs/heads/${this.principale}`].map((v) => path.join(commun, `${v}.lock`)),
    ]
    for (const f of verrous) {
      for (;;) {
        const infos = await stat(f).catch(() => null)
        if (infos === null) break
        if (Date.now() - infos.mtimeMs > VERROU_MAX_MS) {
          await rm(f, { force: true })
          break
        }
        await new Promise((ok) => setTimeout(ok, 300))
      }
    }
  }

  #base(dossier: string): Promise<string> {
    return ligne(dossier, ['merge-base', 'HEAD', `refs/heads/${this.principale}`])
  }

  #dossierGit(dossier: string): Promise<string> {
    return ligne(dossier, ['rev-parse', '--absolute-git-dir'])
  }

  /** Gardé d'une fusion à l'autre, pour ne pas tout réinstaller. Ses fichiers ignorés restent en place. */
  async #placerIntegration(dossier: string): Promise<void> {
    const tete = `refs/heads/${this.principale}`
    if (existsSync(path.join(dossier, '.git')) && (await reussit(dossier, ['rev-parse', 'HEAD']))) {
      await this.leverVerrous(dossier)
      await git(dossier, ['merge', '--abort']).catch(() => {})
      await git(dossier, ['reset', '-q', '--hard'])
      await git(dossier, ['clean', '-fdq'])
      await git(dossier, ['checkout', '-q', '--detach', tete])
      return this.#copierReglages(dossier)
    }
    await mkdir(this.travail, { recursive: true })
    if (existsSync(dossier)) await effacer(dossier)
    await git(this.projet, ['worktree', 'prune'])
    await git(this.projet, ['worktree', 'add', '-q', '--detach', dossier, tete])
    await this.#copierReglages(dossier)
  }

  /** Fait avancer la branche principale et le dossier de l'utilisateur. `null` : fait. */
  async #avancer(commit: string): Promise<ResultatFusion | null> {
    const ref = `refs/heads/${this.principale}`
    const avant = await ligne(this.projet, ['rev-parse', ref])
    const base = await ligne(this.projet, ['rev-parse', `${commit}^1`])
    if (avant !== commit && avant !== base) return { etat: 'main_a_bouge' }

    // l'utilisateur est sur une autre branche : son dossier n'est pas concerné.
    const surPrincipale = (await ligne(this.projet, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')) === ref
    if (surPrincipale) {
      const changes = separer(await git(this.projet, ['diff', '--name-only', '--no-renames', '-z', base, commit]))
      const gene = await this.#fichiersGenants(changes, base, commit)
      if (gene.length > 0) return { etat: 'fichiers_de_tony', fichiers: gene }
      // Seulement les fichiers de la fusion : le reste du dossier et de l'index de l'utilisateur reste tel quel.
      const [presents, retires] = await this.#partager(changes, commit)
      try {
        await this.#poser(commit, presents, retires)
      } catch (e) {
        // Un fichier ouvert ailleurs peut refuser d'être remplacé : on remet tout comme avant.
        const [avantPresents, avantAbsents] = await this.#partager(changes, base)
        await this.#poser(base, avantPresents, avantAbsents).catch(() => {})
        return { etat: 'fichiers_de_tony', fichiers: changes.filter((f) => (e as Error).message.includes(f)).concat(changes).slice(0, 1) }
      }
    }
    if (avant !== commit) {
      // Refusé si la branche a bougé entre-temps : le dossier de l'utilisateur contient alors déjà une version enregistrée ailleurs.
      if (!(await reussit(this.projet, ['update-ref', '-m', 'TDeck : fusion', ref, commit, base]))) return { etat: 'main_a_bouge' }
    }
    return null
  }

  /** Met des fichiers du dossier de l'utilisateur dans l'état d'un commit, et retire ceux qui n'y sont pas. */
  async #poser(commit: string, presents: readonly string[], absents: readonly string[]): Promise<void> {
    const liste = (fichiers: readonly string[]): string => fichiers.map((f) => `:(literal)${f}`).join('\0')
    if (presents.length > 0) await git(this.projet, ['checkout', commit, '--pathspec-from-file=-', '--pathspec-file-nul'], { entree: liste(presents) })
    if (absents.length > 0) await git(this.projet, ['rm', '-q', '-f', '--ignore-unmatch', '--pathspec-from-file=-', '--pathspec-file-nul'], { entree: liste(absents) })
  }

  /** Fichiers de la fusion que l'utilisateur a dans un autre état que l'ancien ou le nouveau. */
  async #fichiersGenants(fichiers: readonly string[], base: string, commit: string): Promise<string[]> {
    if (fichiers.length === 0) return []
    const [ancien, nouveau] = await Promise.all([this.#contenus(base, fichiers), this.#contenus(commit, fichiers)])
    const presents = (await Promise.all(fichiers.map(async (f) => ((await lstat(path.join(this.projet, f)).catch(() => null)) === null ? null : f)))).filter((f) => f !== null)
    const lisibles = (await Promise.all(presents.map(async (f) => ((await lstat(path.join(this.projet, f))).isFile() ? f : null)))).filter((f) => f !== null)
    const ici = new Map<string, string>()
    if (lisibles.length > 0) {
      const ids = (await git(this.projet, ['hash-object', '--stdin-paths'], { entree: lisibles.join('\n') + '\n' })).trim().split('\n')
      lisibles.forEach((f, i) => ici.set(f, ids[i]!))
    }
    // Ce que l'utilisateur a préparé pour un commit compte aussi, même si le fichier lui-même est revenu en arrière.
    const prepares = new Map(separer(await git(this.projet, ['ls-files', '-s', '-z'])).map((l) => [l.slice(l.indexOf('\t') + 1), l.split(' ')[1]!]))
    const connu = (f: string, contenu: string | undefined): boolean => contenu === ancien.get(f) || contenu === nouveau.get(f)
    const la = new Set(presents)
    return fichiers.filter((f) => !connu(f, la.has(f) ? (ici.get(f) ?? 'autre') : undefined) || !connu(f, prepares.get(f)))
  }

  async #contenus(commit: string, fichiers: readonly string[]): Promise<Map<string, string>> {
    const voulus = new Set(fichiers)
    const tout = separer(await git(this.projet, ['ls-tree', '-r', '-z', commit]))
    return new Map(tout.flatMap((l) => {
      const [infos, fichier] = [l.slice(0, l.indexOf('\t')), l.slice(l.indexOf('\t') + 1)]
      return voulus.has(fichier) ? [[fichier, infos.split(' ')[2]!] as const] : []
    }))
  }

  async #partager(fichiers: readonly string[], commit: string): Promise<[string[], string[]]> {
    const la = await this.#contenus(commit, fichiers)
    return [fichiers.filter((f) => la.has(f)), fichiers.filter((f) => !la.has(f))]
  }
}

/** Nom et adresse de l'utilisateur s'il les a réglés, sinon ceux de l'app. */
async function identite(dossier: string): Promise<string[]> {
  return (await reussit(dossier, ['config', 'user.email'])) ? [] : ['-c', 'user.name=TDeck', '-c', 'user.email=tdeck@tdeck.local']
}

function separer(sortie: string): string[] {
  return sortie.split('\0').filter((x) => x !== '')
}

async function etatFichiers(dossier: string): Promise<{ fichier: string; efface: boolean }[]> {
  const champs = (await git(dossier, ['status', '--porcelain', '-z', '-uall', '--no-renames'])).split('\0').filter((x) => x !== '')
  return champs.map((c) => ({ fichier: c.slice(3), efface: c[1] === 'D' || (c[0] === 'D' && c[1] === ' ') }))
}

async function lireDebut(fichier: string, taille: number): Promise<string> {
  const f = await open(fichier, 'r')
  try {
    const { bytesRead, buffer } = await f.read(Buffer.alloc(Math.min(taille, (await f.stat()).size)), 0)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await f.close()
  }
}

const OCCUPE = new Set(['EBUSY', 'EPERM', 'EACCES', 'ENOTEMPTY'])

/** Efface un dossier sans jamais suivre un lien. Un fichier encore ouvert est réessayé 5 fois. */
export async function effacer(cible: string): Promise<void> {
  const infos = await lstat(cible).catch(() => null)
  if (infos === null) return
  if (infos.isDirectory() && !infos.isSymbolicLink()) for (const nom of await readdir(cible)) await effacer(path.join(cible, nom))
  for (let essai = 1; ; essai++) {
    try {
      if (infos.isDirectory() && !infos.isSymbolicLink()) await rmdir(cible)
      else await unlink(cible)
      return
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (code === 'ENOENT') return
      if (essai >= 5 || !OCCUPE.has(code)) throw e
      // Les objets de Git sont en lecture seule : Windows refuse alors de les effacer.
      if (!infos.isSymbolicLink()) await chmod(cible, 0o700).catch(() => {})
      // Un lien de dossier Windows peut demander rmdir plutôt qu'unlink.
      else if (await rmdir(cible).then(() => true, () => false)) return
      await new Promise((r) => setTimeout(r, 150 * essai))
    }
  }
}
