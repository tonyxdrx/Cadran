/**
 * Le journal : tout ce qui s'est passé, dans l'ordre, sans jamais rien changer ni effacer (§8.3).
 *
 *  - Un événement rendu par `ajouter` est sur le disque : il survit à un arrêt brutal.
 *  - Un seul programme écrit : le fichier est verrouillé tant que l'app tourne.
 *  - Un fait annoncé deux fois (même identifiant) n'est écrit qu'une fois.
 */
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import type { Jetons } from '../partage/contrat.ts'
import { fenetresDeLEtape, fenetresOuvertes, rejouer, type EtatProjet } from '../partage/etat.ts'
import { lire, valider, VERSION, type Evenement, type NouvelEvenement } from '../partage/evenements.ts'
import { enResume, enTexte } from '../partage/textes.ts'

/** Marque du fichier (« TDK2 »), pour ne jamais écrire dans la base d'un autre programme. */
const MARQUE = 0x54444b32
const VERSION_BASE = 1
const SAUVEGARDES_GARDEES = 14

const SCHEMA = `
CREATE TABLE evenement (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  id          TEXT NOT NULL UNIQUE,
  version     INTEGER NOT NULL,
  a           INTEGER NOT NULL,
  projet_id   TEXT NOT NULL,
  phase_id    TEXT,
  etape_id    TEXT,
  fenetre_id  TEXT,
  type        TEXT NOT NULL,
  acteur      TEXT NOT NULL,
  ia          TEXT,
  role        TEXT,
  source      TEXT NOT NULL CHECK (source IN ('constate','declare','toi')),
  resume      TEXT CHECK (length(resume) <= 300),
  donnees     TEXT NOT NULL DEFAULT '{}'
) STRICT;

CREATE INDEX ev_projet  ON evenement(projet_id, seq);
CREATE INDEX ev_etape   ON evenement(etape_id, seq);
CREATE INDEX ev_fenetre ON evenement(fenetre_id, seq);

CREATE TRIGGER ev_pas_modifier  BEFORE UPDATE ON evenement
BEGIN SELECT RAISE(ABORT, 'historique en ajout seul'); END;
CREATE TRIGGER ev_pas_supprimer BEFORE DELETE ON evenement
BEGIN SELECT RAISE(ABORT, 'historique en ajout seul'); END;

CREATE VIRTUAL TABLE recherche USING fts5(
  resume, content='evenement', content_rowid='seq',
  tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER ev_recherche AFTER INSERT ON evenement
BEGIN INSERT INTO recherche(rowid, resume) VALUES (new.seq, new.resume); END;

CREATE TABLE message (
  id TEXT PRIMARY KEY, projet_id TEXT NOT NULL, phase_id TEXT,
  de TEXT NOT NULL, vers TEXT NOT NULL, sujet TEXT NOT NULL, texte TEXT NOT NULL,
  a INTEGER NOT NULL, lu INTEGER
) STRICT;
CREATE INDEX msg_non_lus ON message(vers, a) WHERE lu IS NULL;

CREATE TABLE reglage (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL) STRICT;
`

export class ErreurJournal extends Error {
  readonly raison: 'deja_ouvert' | 'abime' | 'autre_programme' | 'trop_recent' | 'identifiant_reutilise' | 'ferme'
  constructor(raison: ErreurJournal['raison'], message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'ErreurJournal'
    this.raison = raison
  }
}

export interface Message {
  id: string
  projetId: string
  phaseId?: string | undefined
  /** Fenêtres, ou 'app'. */
  de: string
  vers: string
  sujet: string
  texte: string
  a: number
}

interface Ligne {
  seq: number; id: string; version: number; a: number; projet_id: string; phase_id: string | null; etape_id: string | null
  fenetre_id: string | null; type: string; acteur: string; ia: string | null; role: string | null; source: string; resume: string | null; donnees: string
}

export class Journal {
  readonly #db: DatabaseSync
  readonly #requetes = new Map<string, StatementSync>()
  readonly #abonnes = new Set<(evenements: readonly Evenement[]) => void>()
  readonly #aAnnoncer: Evenement[][] = []
  readonly #surErreur: (erreur: unknown) => void
  #annonceEnCours = false
  #ouvert = true
  #illisibles = 0

  private constructor(db: DatabaseSync, surErreur: (erreur: unknown) => void) {
    this.#db = db
    this.#surErreur = surErreur
  }

  /** `surErreur` reçoit les fautes des abonnés : elles ne concernent pas l'écriture, déjà faite. */
  static ouvrir(fichier: string, surErreur: (erreur: unknown) => void = console.error): Journal {
    mkdirSync(path.dirname(fichier), { recursive: true })
    // Restauration coupée entre ses deux derniers gestes : la copie saine est complète, on la met en place.
    if (!existsSync(fichier) && existsSync(`${fichier}.tmp`)) renameSync(`${fichier}.tmp`, fichier)
    let db: DatabaseSync | undefined
    try {
      db = new DatabaseSync(fichier, { timeout: 2000, enableForeignKeyConstraints: true })
      preparer(db)
      return new Journal(db, surErreur)
    } catch (e) {
      db?.close()
      throw traduire(e)
    }
  }

  /** Lignes que cette version ne sait pas lire, rencontrées depuis l'ouverture. */
  get illisibles(): number {
    return this.#illisibles
  }

  /**
   * Écrit tout, ou rien. Les messages partent avec les faits qui les annoncent : jamais l'un sans l'autre.
   * Rend les événements avec leur numéro ; un doublon rend celui déjà écrit.
   */
  ajouter(evenements: readonly NouvelEvenement[], messages: readonly Message[] = []): Evenement[] {
    const prets = evenements.map(valider)
    const nouveaux: Evenement[] = []
    const rendus = this.#transaction(() => {
      const faits = prets.map((e) => {
        const ancien = this.#parId(e.id)
        if (ancien !== undefined) {
          if (!memeFait(ancien, e)) throw new ErreurJournal('identifiant_reutilise', `Identifiant déjà pris par un autre fait : ${e.id}`)
          return ancien
        }
        const { lastInsertRowid } = this.#requete(
          'INSERT INTO evenement (id, version, a, projet_id, phase_id, etape_id, fenetre_id, type, acteur, ia, role, source, resume, donnees) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        ).run(e.id, VERSION, e.a, e.projetId, e.phaseId ?? null, e.etapeId ?? null, e.fenetreId ?? null, e.type, e.acteur, e.ia ?? null, e.role ?? null, e.source, e.resume ?? null, JSON.stringify(e.donnees))
        const ecrit: Evenement = { ...e, seq: Number(lastInsertRowid) }
        nouveaux.push(ecrit)
        return ecrit
      })
      for (const m of messages) {
        this.#requete('INSERT INTO message (id, projet_id, phase_id, de, vers, sujet, texte, a) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING')
          .run(m.id, m.projetId, m.phaseId ?? null, m.de, m.vers, enResume(m.sujet), enTexte(m.texte), m.a)
      }
      return faits
    })
    if (nouveaux.length > 0) this.#annoncer(nouveaux)
    return rendus
  }

  /** Prévient après écriture, dans l'ordre du journal. Rend de quoi se désabonner. */
  abonner(suite: (evenements: readonly Evenement[]) => void): () => void {
    this.#abonnes.add(suite)
    return () => void this.#abonnes.delete(suite)
  }

  /** Événements d'un projet, du plus ancien au plus récent. `jusqua` inclus : c'est « Rejouer ». */
  lire(projetId: string, { apres = 0, jusqua = Number.MAX_SAFE_INTEGER }: { apres?: number; jusqua?: number } = {}): Evenement[] {
    return this.#evenements('SELECT * FROM evenement WHERE projet_id = ? AND seq > ? AND seq <= ? ORDER BY seq', projetId, apres, jusqua)
  }

  etat(projetId: string, jusqua?: number): EtatProjet {
    return rejouer(this.lire(projetId, jusqua === undefined ? {} : { jusqua }))
  }

  /** Ce qui s'est passé dans une case, du plus récent au plus ancien, corrections de rattachement comprises. */
  historique(etat: EtatProjet, projetId: string, etapeId: string, limite = 200): Evenement[] {
    const fenetres = JSON.stringify(fenetresDeLEtape(etat, etapeId))
    return this.#evenements(
      `SELECT * FROM evenement WHERE projet_id = :projet AND (
         fenetre_id IN (SELECT value FROM json_each(:fenetres)) OR (etape_id = :etape AND fenetre_id IS NULL)
       ) ORDER BY seq DESC LIMIT :limite`,
      { projet: projetId, fenetres, etape: etapeId, limite },
    )
  }

  /** Cherche dans les résumés, sans tenir compte des accents ni des majuscules. */
  chercher(projetId: string, texte: string, limite = 50): Evenement[] {
    // Chaque mot est mis entre guillemets : rien de ce que l'utilisateur tape n'est pris pour une commande.
    const mots = (texte.match(/[\p{L}\p{N}]+/gu) ?? []).map((m) => `"${m}"*`).join(' ')
    if (mots === '') return []
    return this.#evenements('SELECT e.* FROM recherche r JOIN evenement e ON e.seq = r.rowid WHERE r.resume MATCH ? AND e.projet_id = ? ORDER BY e.seq DESC LIMIT ?', mots, projetId, limite)
  }

  /** Un fait précis, par son identifiant. */
  evenement(id: string): Evenement | undefined {
    return this.#parId(id)
  }

  /** Les messages non lus d'un agent parti passent à son remplaçant. */
  transferer(de: string, vers: string): void {
    this.#requete('UPDATE message SET vers = ? WHERE vers = ? AND lu IS NULL').run(vers, de)
  }

  /** À la fin d'une phase : le texte des messages lus et des consignes s'efface, l'historique garde qui a prévenu qui et le sujet. */
  effacerMessages(projetId: string, phaseId: string): void {
    this.#requete("DELETE FROM message WHERE projet_id = ? AND phase_id = ? AND (lu IS NOT NULL OR vers LIKE 'consigne:%')").run(projetId, phaseId)
  }

  /** Jetons consommés par un projet depuis cette date. */
  jetons(projetId: string, depuis: number): Jetons {
    return this.#compterJetons('projet_id', projetId, depuis)
  }

  /** Jetons consommés par une IA depuis cette date, tous projets confondus, même retirés. */
  jetonsIa(ia: string, depuis: number): Jetons {
    return this.#compterJetons('ia', ia, depuis)
  }

  #compterJetons(colonne: 'projet_id' | 'ia', valeur: string, depuis: number): Jetons {
    const l = this.#requete(`
      SELECT coalesce(sum(neufs + relus), 0) AS total, coalesce(sum(relus), 0) AS relus, coalesce(sum(repos * (neufs + relus)), 0) AS repos FROM (
        SELECT json_extract(donnees, '$.nombre') AS neufs, coalesce(json_extract(donnees, '$.relus'), 0) AS relus, coalesce(json_extract(donnees, '$.repos'), 0) AS repos
        FROM evenement WHERE ${colonne} = ? AND type = 'jetons.releves' AND a >= ?)`).get(valeur, depuis)!
    return { total: Number(l['total']), relus: Number(l['relus']), repos: Number(l['repos']) }
  }

  projets(): string[] {
    return this.#requete("SELECT projet_id FROM evenement WHERE type = 'projet.cree' GROUP BY projet_id ORDER BY min(seq)").all().map((l) => String(l['projet_id']))
  }

  messagesNonLus(vers: string): Message[] {
    return this.#requete('SELECT id, projet_id, phase_id, de, vers, sujet, texte, a FROM message WHERE vers = ? AND lu IS NULL ORDER BY a, rowid').all(vers).map((l) => ({
      id: String(l['id']), projetId: String(l['projet_id']), phaseId: l['phase_id'] === null ? undefined : String(l['phase_id']),
      de: String(l['de']), vers: String(l['vers']), sujet: String(l['sujet']), texte: String(l['texte']), a: Number(l['a']),
    }))
  }

  /** Le texte d'un message, lu ou non. `undefined` s'il a été effacé à la fin de sa phase. */
  texteDe(id: string): string | undefined {
    const l = this.#requete('SELECT texte FROM message WHERE id = ?').get(id)
    return l === undefined ? undefined : String(l['texte'])
  }

  /** À appeler une fois la réponse partie vers l'agent, pas avant : un message ne doit pas se perdre en route. */
  marquerLus(ids: readonly string[], a: number): void {
    this.#requete('UPDATE message SET lu = ? WHERE lu IS NULL AND id IN (SELECT value FROM json_each(?))').run(a, JSON.stringify(ids))
  }

  reglage(cle: string): string | undefined {
    const l = this.#requete('SELECT valeur FROM reglage WHERE cle = ?').get(cle)
    return l === undefined ? undefined : String(l['valeur'])
  }

  regler(cle: string, valeur: string): void {
    this.#requete('INSERT INTO reglage (cle, valeur) VALUES (?, ?) ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur').run(cle, valeur)
  }

  /**
   * Au démarrage : ferme dans l'historique les fenêtres restées ouvertes quand l'app s'est arrêtée.
   * Elles passent à « Interrompu », avec « Reprendre ». Sans effet si on l'appelle deux fois.
   */
  constaterArret(a: number): Evenement[] {
    const faits: NouvelEvenement[] = this.projets().flatMap((projetId) =>
      fenetresOuvertes(this.etat(projetId)).map((f): NouvelEvenement => ({
        id: `arret:${f.id}:${f.seq}`, a, projetId, etapeId: f.etapeId ?? undefined, fenetreId: f.id,
        type: 'fenetre.fermee', acteur: 'app', ia: f.ia, role: f.role, source: 'constate', resume: `${f.nom} interrompu par l'arrêt de Cadran`, donnees: { raison: 'app' },
      })),
    )
    return this.ajouter(faits)
  }

  /**
   * Copie complète, vérifiée avant d'être gardée. Rend le chemin de la copie.
   * « jour » : une par jour, les 14 dernières. « maj » : avant une mise à jour, jamais effacée ici.
   *
   * VACUUM INTO, et non backup() de Node : celle-ci travaille dans un autre fil et échoue si l'app
   * écrit au même moment (constaté). Ici, l'écriture attend la fin de la copie.
   */
  sauvegarder(dossier: string, date: Date, genre: 'jour' | 'maj' = 'jour'): string {
    this.#verifierOuvert()
    mkdirSync(dossier, { recursive: true })
    const jour = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const cible = path.join(dossier, genre === 'jour' ? `journal-${jour}.db` : `avant-maj-${jour}-${date.getTime()}.db`)
    const essai = `${cible}.tmp`
    rmSync(essai, { force: true })
    try {
      this.#requete('VACUUM INTO ?').run(essai)
      controlerFichier(essai)
      forcerSurDisque(essai)
      renameSync(essai, cible)
    } catch (e) {
      rmSync(essai, { force: true })
      throw e
    }
    if (genre === 'jour') for (const vieux of sauvegardes(dossier).slice(SAUVEGARDES_GARDEES)) rmSync(vieux, { force: true })
    return cible
  }

  fermer(): void {
    if (!this.#ouvert) return
    this.#ouvert = false
    this.#requetes.clear()
    this.#abonnes.clear()
    this.#db.close()
  }

  #evenements(sql: string, ...params: SQLInputValue[] | [Record<string, SQLInputValue>]): Evenement[] {
    const lignes = this.#requete(sql).all(...(params as SQLInputValue[])) as unknown as Ligne[]
    return lignes.flatMap((l) => {
      const e = depuisLigne(l)
      if (e === null) this.#illisibles++
      return e ?? []
    })
  }

  #parId(id: string): Evenement | undefined {
    const l = this.#requete('SELECT * FROM evenement WHERE id = ?').get(id) as unknown as Ligne | undefined
    return l === undefined ? undefined : (depuisLigne(l) ?? undefined)
  }

  #requete(sql: string): StatementSync {
    this.#verifierOuvert()
    let r = this.#requetes.get(sql)
    if (r === undefined) this.#requetes.set(sql, (r = this.#db.prepare(sql)))
    return r
  }

  #verifierOuvert(): void {
    if (!this.#ouvert) throw new ErreurJournal('ferme', 'Le journal est fermé.')
  }

  #transaction<T>(travail: () => T): T {
    this.#verifierOuvert()
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      const resultat = travail()
      this.#db.exec('COMMIT')
      return resultat
    } catch (e) {
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK')
      throw e
    }
  }

  /** Un abonné peut ajouter un événement à son tour : il est annoncé après, à tous, dans l'ordre. */
  #annoncer(evenements: Evenement[]): void {
    this.#aAnnoncer.push(evenements)
    if (this.#annonceEnCours) return
    this.#annonceEnCours = true
    try {
      for (let lot = this.#aAnnoncer.shift(); lot !== undefined; lot = this.#aAnnoncer.shift()) {
        for (const suite of [...this.#abonnes]) {
          try {
            suite(lot)
          } catch (e) {
            this.#surErreur(e)
          }
        }
      }
    } finally {
      this.#annonceEnCours = false
    }
  }
}

/** Sauvegardes du jour, de la plus récente à la plus ancienne. */
export function sauvegardes(dossier: string): string[] {
  if (!existsSync(dossier)) return []
  return readdirSync(dossier).filter((n) => /^journal-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort().reverse().map((n) => path.join(dossier, n))
}

/**
 * Remplace un journal abîmé par la dernière sauvegarde saine. L'ancien est mis de côté, jamais effacé.
 * Rend la sauvegarde utilisée, ou `null` s'il n'y en a pas de saine : rien n'est alors touché.
 */
export function restaurer(fichier: string, dossier: string, a: number): { sauvegarde: string; misDeCote: string } | null {
  for (const sauvegarde of sauvegardes(dossier)) {
    try {
      controlerFichier(sauvegarde)
    } catch {
      continue
    }
    const essai = `${fichier}.tmp`
    copyFileSync(sauvegarde, essai)
    forcerSurDisque(essai)
    const misDeCote = `${fichier}.abime-${a}`
    // Le -wal appartient à l'ancien fichier : laissé à côté du nouveau, il l'abîmerait.
    for (const fin of ['', '-wal', '-shm']) if (existsSync(fichier + fin)) renameSync(fichier + fin, misDeCote + fin)
    renameSync(essai, fichier)
    return { sauvegarde, misDeCote }
  }
  return null
}

function preparer(db: DatabaseSync): void {
  // Verrou gardé jusqu'à la fermeture : une seconde app ne peut pas écrire en même temps.
  db.exec('PRAGMA locking_mode = EXCLUSIVE')
  const nombre = (nom: string): number => Number(db.prepare(`PRAGMA ${nom}`).get()?.[nom])
  const marque = nombre('application_id')
  const version = nombre('user_version')
  const vide = Number(db.prepare('SELECT count(*) AS n FROM sqlite_schema').get()?.['n']) === 0
  if (!vide && marque !== MARQUE) throw new ErreurJournal('autre_programme', "Ce fichier n'est pas un journal TDeck.")
  if (version > VERSION_BASE) throw new ErreurJournal('trop_recent', 'Ce journal vient d’une version plus récente de TDeck.')
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
  db.exec('BEGIN IMMEDIATE')
  if (vide) db.exec(`${SCHEMA}; PRAGMA application_id = ${MARQUE}; PRAGMA user_version = ${VERSION_BASE}`)
  db.exec('COMMIT')
  controler(db)
}

function controler(db: DatabaseSync): void {
  const resultat = db.prepare('PRAGMA quick_check(1)').get()?.['quick_check']
  if (resultat !== 'ok') throw new ErreurJournal('abime', `Journal abîmé : ${String(resultat)}`)
}

function controlerFichier(fichier: string): void {
  const db = new DatabaseSync(fichier, { readOnly: true })
  try {
    controler(db)
  } finally {
    db.close()
  }
}

/** Sans cela, une coupure de courant juste après pourrait laisser une copie vide. */
function forcerSurDisque(fichier: string): void {
  const f = openSync(fichier, 'r+')
  try {
    fsyncSync(f)
  } finally {
    closeSync(f)
  }
}

function traduire(e: unknown): unknown {
  const code = (e as { errcode?: number }).errcode
  if (code === undefined) return e
  const base = code & 0xff
  if (base === 5 || base === 6) return new ErreurJournal('deja_ouvert', 'TDeck est déjà ouvert.', e)
  if (base === 11 || base === 26) return new ErreurJournal('abime', 'Journal abîmé.', e)
  return e
}

function depuisLigne(l: Ligne): Evenement | null {
  let donnees: unknown
  try {
    donnees = JSON.parse(l.donnees)
  } catch {
    return null
  }
  const e = lire(l.version, {
    id: l.id, a: l.a, projetId: l.projet_id, phaseId: l.phase_id ?? undefined, etapeId: l.etape_id ?? undefined, fenetreId: l.fenetre_id ?? undefined,
    type: l.type, acteur: l.acteur, ia: l.ia ?? undefined, role: l.role ?? undefined, source: l.source, resume: l.resume ?? undefined, donnees,
  })
  return e === null ? null : { ...e, seq: l.seq }
}

/** Même fait, à la date près : la seconde annonce arrive forcément plus tard. */
function memeFait(ancien: Evenement, nouveau: NouvelEvenement): boolean {
  const net = (e: NouvelEvenement): unknown => JSON.parse(JSON.stringify({ ...e, a: 0, seq: 0 }))
  return isDeepStrictEqual(net(ancien), net(nouveau))
}
