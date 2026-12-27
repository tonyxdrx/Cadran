import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { executer } from '../src/principal/executer.ts'
import { Depot, dossierTemporaire, effacer, enNom, git } from '../src/principal/git.ts'
import { autresRegles } from '../src/principal/regles.ts'

// Lancer Git coûte cher sous Windows : un essai en demande des dizaines, 5 secondes ne suffisent pas toujours.
vi.setConfig({ testTimeout: 30_000 })

let base: string
let projet: string
let depot: Depot
const lire = (...m: string[]): string => readFileSync(path.join(...m), 'utf8')
const ecrire = (texte: string, ...m: string[]): void => {
  mkdirSync(path.dirname(path.join(...m)), { recursive: true })
  writeFileSync(path.join(...m), texte)
}
const statut = (): Promise<string> => git(projet, ['status', '--porcelain'])
const journal = async (branche = 'main'): Promise<string[]> => (await git(projet, ['log', '--first-parent', '--format=%s', branche])).trim().split('\n')
let n = 0
const enregistrer = (dossier: string, message = 'E1 : essai', sauf: string[] = []): Promise<string | null> => depot.enregistrer(dossier, { operation: `op-${++n}`, auteur: '@lynx (codex)', message, sauf })
const fusionner = (source: string, plus: Partial<Parameters<Depot['fusionner']>[0]> = {}) => depot.fusionner({ operation: `f-${++n}`, source, message: 'Fusionne E1', noter: () => {}, ...plus })

beforeEach(async () => {
  base = mkdtempSync(path.join(tmpdir(), 'git é '))
  projet = path.join(base, 'mon projet')
  ecrire('un\n', projet, 'a.txt')
  ecrire('vieux\n', projet, 'vieux.txt')
  ecrire('node_modules/\n', projet, '.gitignore')
  await Depot.initialiser(projet)
  // Git pour Windows change souvent les fins de ligne : c'est le réglage du PC, pas ce qu'on vérifie ici.
  await git(projet, ['config', 'core.autocrlf', 'false'])
  depot = new Depot(projet, 'main', path.join(base, 'travail'))
})
afterEach(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

it('noms de branche', () => {
  expect(enNom('P9-2 Liens & services')).toBe('p9-2-liens-services')
  expect(enNom('Écran « Été »')).toBe('ecran-ete')
  expect(enNom('???')).toBe('etape')
  expect(enNom('a'.repeat(39) + ' b')).toBe('a'.repeat(39))
})

it('reconnaît un projet utilisable et nomme le reste', async () => {
  expect(await Depot.examiner(projet)).toEqual({ branche: 'main' })
  expect(await Depot.examiner(path.join(base, 'rien'))).toEqual({ refus: 'absent' })
  const nu = path.join(base, 'nu')
  mkdirSync(nu)
  expect(await Depot.examiner(nu)).toEqual({ refus: 'sans_git' })
  await git(nu, ['init', '-q'])
  expect(await Depot.examiner(nu)).toEqual({ refus: 'sans_commit' })
  mkdirSync(path.join(projet, 'sous'))
  expect(await Depot.examiner(path.join(projet, 'sous'))).toEqual({ refus: 'pas_racine' })
  await git(projet, ['checkout', '-q', '--detach'])
  expect(await Depot.examiner(projet)).toEqual({ refus: 'sans_branche' })
})

describe('un agent', () => {
  it('travaille à part, l’app enregistre à son nom, puis fusionne', async () => {
    const { dossier, branche } = await depot.ouvrirRealisation('P9-1', '@lynx')
    expect(branche).toBe('tdeck/p9-1-lynx')
    ecrire('deux\n', dossier, 'a.txt')
    ecrire('neuf\n', dossier, 'src/é à.txt')
    rmSync(path.join(dossier, 'vieux.txt'))
    expect([...(await depot.examiner(dossier)).modifies].sort()).toEqual(['a.txt', 'src/é à.txt', 'vieux.txt'])
    const commit = (await enregistrer(dossier))!
    expect(await git(projet, ['log', '-1', '--format=%an <%ae>', commit])).toBe('@lynx (codex) <lynx@tdeck.local>\n')
    expect((await depot.fichiers(commit)).sort()).toEqual(['a.txt', 'src/é à.txt', 'vieux.txt'])
    expect(lire(projet, 'a.txt')).toBe('un\n')
    expect(await depot.retirer(dossier)).toBe(false) // pas encore fusionné : gardé

    // l'utilisateur a ses propres fichiers en cours : ils ne bougent pas.
    ecrire('à moi', projet, 'perso.txt')
    ecrire('prêt', projet, 'prepare.txt')
    await git(projet, ['add', 'prepare.txt'])
    const notes: string[] = []
    const r = await fusionner(commit, { tester: async () => ({ code: 0, sortie: '', delaiDepasse: false }), noter: (c, x) => notes.push(`${c} ${x}`) })
    expect(r).toMatchObject({ etat: 'fusionnee', test: 'reussi' })
    expect(notes).toHaveLength(1)
    expect(lire(projet, 'a.txt')).toBe('deux\n')
    expect(lire(projet, 'src', 'é à.txt')).toBe('neuf\n')
    expect(existsSync(path.join(projet, 'vieux.txt'))).toBe(false)
    expect(await statut()).toBe('A  prepare.txt\n?? perso.txt\n')
    expect(await journal()).toEqual(['Fusionne E1', 'Point de départ'])
    expect(await depot.retirer(dossier)).toBe(true)
    expect(existsSync(dossier)).toBe(false)
    expect(await git(projet, ['branch', '--list', 'tdeck/*'])).toBe('')
  })

  it('n’a rien changé : pas de commit', async () => {
    const { dossier } = await depot.ouvrirRealisation('E', '@a')
    expect(await enregistrer(dossier)).toBeNull()
  })

  it('même opération rappelée : un seul commit', async () => {
    const { dossier } = await depot.ouvrirRealisation('E', '@a')
    ecrire('x', dossier, 'x')
    const o = { operation: 'op-fixe', auteur: '@a', message: 'm' }
    const c = await depot.enregistrer(dossier, o)
    ecrire('y', dossier, 'y') // écrit entre-temps : appartient au prochain rendu
    expect(await depot.enregistrer(dossier, o)).toBe(c)
  })

  it('fichiers suspects, illisibles et marques de conflit', async () => {
    const { dossier } = await depot.ouvrirRealisation('E', '@a')
    ecrire('A=1', dossier, '.env')
    ecrire('A=', dossier, '.env.example')
    ecrire('const k = "sk-ant-abcdefghijklmnopqrstuvwxyz0123"', dossier, 'k.ts')
    ecrire('const task = "sk-court"', dossier, 'ok.ts')
    ecrire('<<<<<<< HEAD\na\n=======\nb\n>>>>>>> main\n', dossier, 'c.txt')
    ecrire('Titre\n=======\n', dossier, 'doc.md')
    writeFileSync(path.join(dossier, 'gros.bin'), Buffer.alloc(11 << 20))
    const x = await depot.examiner(dossier)
    expect([...x.suspects].sort()).toEqual(['.env', 'gros.bin', 'k.ts'])
    expect(x.conflits).toEqual(['c.txt'])
    expect(x.illisibles).toEqual([])
    const c = await enregistrer(dossier, 'm', ['.env', 'gros.bin', 'k.ts'])
    expect((await depot.fichiers(c!)).sort()).toEqual(['.env.example', 'c.txt', 'doc.md', 'ok.ts'])
    expect(await depot.retirer(dossier)).toBe(false) // le .env n'est enregistré nulle part
  })

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('fichier illisible nommé', async () => {
    const { dossier } = await depot.ouvrirRealisation('E', '@a')
    ecrire('x', dossier, 'secret')
    chmodSync(path.join(dossier, 'secret'), 0)
    expect((await depot.examiner(dossier)).illisibles).toEqual(['secret'])
  })
})

describe('fusion', () => {
  const travail = async (nom: string, texte: string, fichier = 'a.txt'): Promise<{ dossier: string; commit: string; branche: string }> => {
    const { dossier, branche } = await depot.ouvrirRealisation('E', nom)
    ecrire(texte, dossier, fichier)
    return { dossier, branche, commit: (await enregistrer(dossier))! }
  }

  it('conflit : main ne bouge pas, l’agent reçoit les marques, puis son nouveau rendu passe', async () => {
    const a = await travail('@a', 'version a\n')
    const b = await travail('@b', 'version b\n')
    expect(await fusionner(a.commit)).toMatchObject({ etat: 'fusionnee', test: 'sans_test' })
    expect(await fusionner(b.commit)).toEqual({ etat: 'conflit', fichiers: ['a.txt'] })
    expect(lire(projet, 'a.txt')).toBe('version a\n')
    expect(await depot.apporterPrincipale(b.dossier)).toEqual(['a.txt'])
    expect(await depot.apporterPrincipale(b.dossier)).toEqual(['a.txt']) // rappelée : sans effet
    expect((await depot.examiner(b.dossier)).conflits).toEqual(['a.txt'])
    ecrire('version a et b\n', b.dossier, 'a.txt')
    const c = (await enregistrer(b.dossier))!
    expect(await fusionner(c)).toMatchObject({ etat: 'fusionnee' })
    expect(lire(projet, 'a.txt')).toBe('version a et b\n')
  })

  it('tests ratés ou trop longs : main ne bouge pas', async () => {
    const { commit } = await travail('@a', 'BUG')
    expect(await fusionner(commit, { tester: async (d) => ({ code: lire(d, 'a.txt').includes('BUG') ? 1 : 0, sortie: 'raté', delaiDepasse: false }) })).toEqual({ etat: 'tests', sortie: 'raté' })
    expect(await fusionner(commit, { tester: async () => ({ code: null, sortie: '…', delaiDepasse: true }) })).toEqual({ etat: 'delai', sortie: '…' })
    expect(await journal()).toEqual(['Point de départ'])
  })

  it('Tony a modifié le même fichier : le sien reste, main ne bouge pas', async () => {
    const { commit } = await travail('@a', 'agent')
    ecrire('travail de Tony', projet, 'a.txt')
    expect(await fusionner(commit)).toEqual({ etat: 'fichiers_de_tony', fichiers: ['a.txt'] })
    expect(lire(projet, 'a.txt')).toBe('travail de Tony')
    expect(await journal()).toEqual(['Point de départ'])
    // Préparé pour un commit puis remis comme avant dans le dossier : compte aussi.
    await git(projet, ['add', 'a.txt'])
    ecrire('un\n', projet, 'a.txt')
    expect(await fusionner(commit)).toMatchObject({ etat: 'fichiers_de_tony' })
  })

  it('Tony a créé un fichier du même nom que celui de l’agent', async () => {
    const { commit } = await travail('@a', 'agent', 'neuf.txt')
    ecrire('à Tony', projet, 'neuf.txt')
    expect(await fusionner(commit)).toEqual({ etat: 'fichiers_de_tony', fichiers: ['neuf.txt'] })
    expect(lire(projet, 'neuf.txt')).toBe('à Tony')
  })

  it('main a bougé pendant les tests : rien n’est écrasé, recommencer suffit', async () => {
    const { commit } = await travail('@a', 'agent')
    const r = await fusionner(commit, {
      tester: async () => {
        ecrire('commit de Tony', projet, 'tony.txt')
        await git(projet, ['add', '-A'])
        await git(projet, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'Tony'])
        return { code: 0, sortie: '', delaiDepasse: false }
      },
    })
    expect(r).toEqual({ etat: 'main_a_bouge' })
    expect(await journal()).toEqual(['Tony', 'Point de départ'])
    expect(await fusionner(commit)).toMatchObject({ etat: 'fusionnee' })
    expect(await journal()).toEqual(['Fusionne E1', 'Tony', 'Point de départ'])
  })

  it('Tony est sur une autre branche : son dossier ne change pas', async () => {
    await git(projet, ['checkout', '-q', '-b', 'perso'])
    const { commit } = await travail('@a', 'agent')
    expect(await fusionner(commit)).toMatchObject({ etat: 'fusionnee' })
    expect(lire(projet, 'a.txt')).toBe('un\n')
    expect(await statut()).toBe('')
    expect((await journal())[0]).toBe('Fusionne E1')
  })

  it('coupure après les tests : on ne refait que le dernier geste', async () => {
    const { commit } = await travail('@a', 'agent')
    let note = ''
    await expect(fusionner(commit, { noter: (c) => { note = c; throw new Error('coupure') } })).rejects.toThrow('coupure')
    expect(await fusionner(commit, { dejaTestee: { commit: note, resultat: 'reussi' }, tester: async () => { throw new Error('déjà fait') } })).toMatchObject({ etat: 'fusionnee', commit: note })
    // Et une fois de plus, comme si la coupure était arrivée juste après.
    expect(await fusionner(commit, { dejaTestee: { commit: note, resultat: 'reussi' } })).toMatchObject({ etat: 'fusionnee', commit: note })
    expect(await journal()).toEqual(['Fusionne E1', 'Point de départ'])
  })

  it('garde le dossier d’intégration et ses fichiers ignorés', async () => {
    const a = await travail('@a', 'agent')
    await fusionner(a.commit, { preparer: async (d) => (ecrire('x', d, 'node_modules', 'm.js'), ecrire('reste', d, 'trace.txt'), { code: 0, sortie: '', delaiDepasse: false }) })
    const b = await travail('@b', 'suite', 'b.txt')
    let vu: [boolean, boolean] = [false, true]
    await fusionner(b.commit, { tester: async (d) => ((vu = [existsSync(path.join(d, 'node_modules', 'm.js')), existsSync(path.join(d, 'trace.txt'))]), { code: 0, sortie: '', delaiDepasse: false }) })
    expect(vu).toEqual([true, false])
  })
})

it('contrôleur : reposé sur le nouveau commit, ses notes mises de côté', async () => {
  const { dossier } = await depot.ouvrirRealisation('E', '@a')
  ecrire('v1', dossier, 'a.txt')
  const c1 = (await enregistrer(dossier))!
  const controle = await depot.ouvrirControle('@b', c1)
  expect(lire(controle, 'a.txt')).toBe('v1')
  ecrire('mes notes', controle, 'notes.txt')
  ecrire('modifié', controle, 'a.txt')
  ecrire('v2', dossier, 'a.txt')
  const c2 = (await enregistrer(dossier))!
  await depot.replacer(controle, c2)
  expect(lire(controle, 'a.txt')).toBe('v2')
  expect(await depot.tete(controle)).toBe(c2)
  expect(await git(projet, ['stash', 'list'])).toContain('notes du contrôle')
})

it('effacer ne suit pas les liens', async () => {
  const origine = path.join(base, 'origine')
  ecrire('précieux', origine, 'garde.txt')
  const cible = path.join(base, 'cible')
  ecrire('x', cible, 'sous', 'x.txt')
  symlinkSync(origine, path.join(cible, 'sous', 'lien'), process.platform === 'win32' ? 'junction' : 'dir')
  await effacer(cible)
  expect(existsSync(cible)).toBe(false)
  expect(lire(origine, 'garde.txt')).toBe('précieux')
})

it('refuse de retirer un dossier hors du dossier de travail', async () => {
  await expect(depot.retirer(projet)).rejects.toThrow('Hors du dossier')
  await expect(depot.retirer(path.join(base, 'travail', '..', 'mon projet'))).rejects.toThrow('Hors du dossier')
})

it('verrou laissé par un Git tué : levé s’il est vieux', async () => {
  const f = path.join(projet, '.git', 'index.lock')
  writeFileSync(f, '')
  const vieux = Date.now() / 1000 - 60
  utimesSync(f, vieux, vieux)
  await depot.leverVerrous(projet)
  expect(existsSync(f)).toBe(false)
})

it('git s’arrête avant d’avoir lu ce qu’on lui envoie : une erreur claire, rien qui s’échappe', async () => {
  await expect(git(projet, ['option-inconnue'], { entree: 'x'.repeat(8 << 20) })).rejects.toThrow('git option-inconnue')
})

describe('dossiers séparés', () => {
  it('les réglages ignorés par Git sont copiés, jamais enregistrés', async () => {
    ecrire('node_modules/\n.env\n*.local.json\n', projet, '.gitignore')
    ecrire('PORT=1\n', projet, '.env')
    ecrire('{}', projet, 'src/base.local.json')
    ecrire('A=1\n', projet, '.env.perso')
    ecrire('x', projet, 'src/x.txt')
    await git(projet, ['add', '.gitignore', 'src/x.txt'])
    await git(projet, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'règles'])
    const { dossier } = await depot.ouvrirRealisation('E1', '@lynx')
    expect(lire(dossier, '.env')).toBe('PORT=1\n')
    expect(existsSync(path.join(dossier, 'src/base.local.json'))).toBe(true)
    expect(existsSync(path.join(dossier, '.env.perso'))).toBe(false) // pas ignoré : partirait dans un commit
    ecrire('deux\n', dossier, 'a.txt')
    const commit = (await enregistrer(dossier))!
    expect(await depot.fichiers(commit)).toEqual(['a.txt'])
    expect((await fusionner(commit)).etat).toBe('fusionnee')
    expect(await depot.retirer(dossier)).toBe(true)
    expect(existsSync(dossier)).toBe(false)
    expect(await git(projet, ['worktree', 'list'])).not.toContain('lynx')
  })
  it('deux agents en même temps : chacun ses fichiers temporaires, sa base et ses tests', async () => {
    ecrire(`const fs = require('fs'), os = require('os'), path = require('path')
const moi = process.argv[2], f = path.join(os.tmpdir(), 'cache.txt')
fs.writeFileSync(f, moi); fs.writeFileSync('base.db', moi)
setTimeout(() => process.exit(fs.readFileSync(f, 'utf8') === moi && fs.readFileSync('base.db', 'utf8') === moi ? 0 : 1), 400)
`, projet, 'essai.cjs')
    await git(projet, ['add', '-A'])
    await git(projet, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'essai'])
    const [a, b] = [await depot.ouvrirRealisation('E1', '@lynx'), await depot.ouvrirRealisation('E2', '@raven')]
    const r = await Promise.all([executer('node essai.cjs un', a.dossier, 20_000, null), executer('node essai.cjs deux', b.dossier, 20_000, null)])
    expect(r.map((x) => x.code)).toEqual([0, 0])
    expect(existsSync(dossierTemporaire(a.dossier))).toBe(true)
    rmSync(path.join(a.dossier, 'base.db'))
    expect(await depot.retirer(a.dossier)).toBe(true)
    expect(existsSync(dossierTemporaire(a.dossier))).toBe(false)
  })
  it('étape retirée : le dossier part, le travail reste dans sa branche', async () => {
    const { dossier, branche } = await depot.ouvrirRealisation('E1', '@lynx')
    ecrire('à garder\n', dossier, 'neuf.txt')
    expect(await depot.retirer(dossier)).toBe(false)
    expect(await depot.retirer(dossier, true)).toBe(true)
    expect(existsSync(dossier)).toBe(false)
    expect(await git(projet, ['show', `${branche}:neuf.txt`])).toBe('à garder\n')
  })
})

describe('annuler', () => {
  const une = async (texte: string, nom: string): Promise<string> => {
    const { dossier } = await depot.ouvrirRealisation('E1', nom)
    ecrire(texte, dossier, 'a.txt')
    const r = await fusionner((await enregistrer(dossier))!)
    if (r.etat !== 'fusionnee') throw new Error(r.etat)
    return r.commit
  }
  it('défait la fusion une seule fois, sans toucher aux autres fichiers', async () => {
    const f = await une('deux\n', '@lynx')
    expect(lire(projet, 'a.txt')).toBe('deux\n')
    expect(await depot.changements({ fusion: f })).toMatchObject({ fichiers: [{ nom: 'a.txt', plus: 1, moins: 1 }], coupe: false })
    ecrire('à moi', projet, 'perso.txt')
    const r = await depot.annuler(f, 'Annule E1')
    expect(r.etat).toBe('annulee')
    expect(lire(projet, 'a.txt')).toBe('un\n')
    expect(lire(projet, 'perso.txt')).toBe('à moi')
    expect(await depot.annuler(f, 'Annule E1')).toEqual(r)
    expect((await journal()).filter((x) => x === 'Annule E1')).toHaveLength(1)
  })
  it('conflit avec un travail plus récent : rien ne bouge', async () => {
    const f = await une('deux\n', '@lynx')
    await une('trois\n', '@raven')
    const avant = await depot.tetePrincipale()
    expect(await depot.annuler(f, 'x')).toEqual({ etat: 'conflit', fichiers: ['a.txt'] })
    expect(await depot.tetePrincipale()).toBe(avant)
    expect(lire(projet, 'a.txt')).toBe('trois\n')
  })
  it('montre le travail en cours, fichiers neufs compris', async () => {
    const { dossier } = await depot.ouvrirRealisation('E1', '@lynx')
    ecrire('deux\n', dossier, 'a.txt')
    ecrire('x\n', dossier, 'neuf é.txt')
    const c = await depot.changements({ dossier })
    expect(c.fichiers).toEqual([{ nom: 'a.txt', plus: 1, moins: 1 }, { nom: 'neuf é.txt', plus: null, moins: null }])
    expect(c.texte).toContain('+deux')
  })
})

it('nomme seulement les règles que l’outil ne charge pas seul', () => {
  expect(autresRegles(projet, 'claude')).toBeNull()
  ecrire('Règle A', projet, 'AGENTS.md')
  expect([autresRegles(projet, 'claude'), autresRegles(projet, 'codex')]).toEqual(['AGENTS.md', null])
  ecrire('@AGENTS.md', projet, 'CLAUDE.md')
  expect([autresRegles(projet, 'claude'), autresRegles(projet, 'codex')]).toEqual([null, null])
  ecrire('Règle B', projet, 'CLAUDE.md')
  expect([autresRegles(projet, 'claude'), autresRegles(projet, 'antigravity')]).toEqual(['AGENTS.md', 'CLAUDE.md'])
})
