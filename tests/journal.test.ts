import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { appliquer, ETAT_VIDE, etatEtape } from '../src/partage/etat.ts'
import type { Evenement, NouvelEvenement } from '../src/partage/evenements.ts'
import { ErreurJournal, Journal, restaurer, sauvegardes, type Message } from '../src/principal/journal.ts'
import { chaineMaquette, Recit } from './aide.ts'

let dossier: string
let fichier: string
const ouverts: Journal[] = []
const ouvrir = (f = fichier): Journal => {
  const j = Journal.ouvrir(f, (e) => { throw e })
  ouverts.push(j)
  return j
}
const refus = (raison: ErreurJournal['raison']) => expect.objectContaining({ raison })
const attraper = (f: () => unknown): unknown => { try { f() } catch (e) { return e } return undefined }

beforeEach(() => {
  dossier = mkdtempSync(path.join(tmpdir(), 'journal é-'))
  fichier = path.join(dossier, 'données', 'journal.db')
})
afterEach(() => {
  for (const j of ouverts.splice(0)) j.fermer()
  rmSync(dossier, { recursive: true, force: true })
})

const message = (id: string, vers = '@lynx'): Message => ({ id, projetId: 'tdeck', de: '@raven', vers, sujet: 'corrections', texte: 'ligne 1\nligne 2', a: 1 })

describe('écrire et relire', () => {
  it('rend la même chaîne après fermeture', () => {
    const j = ouvrir()
    const ecrits = j.ajouter(chaineMaquette().faits)
    const etat = j.etat('tdeck')
    j.fermer()
    const k = ouvrir()
    expect(k.lire('tdeck')).toEqual(ecrits)
    expect(k.etat('tdeck')).toEqual(etat)
    expect(k.projets()).toEqual(['tdeck'])
    expect(k.illisibles).toBe(0)
  })

  it('« Rejouer » s’arrête où on veut', () => {
    const j = ouvrir()
    const faits = j.ajouter(chaineMaquette().faits)
    const milieu = faits[200]!.seq
    expect(j.etat('tdeck', milieu)).toEqual(faits.slice(0, 201).reduce(appliquer, ETAT_VIDE))
  })

  it('un fait annoncé deux fois n’est écrit qu’une fois, même avec une autre heure', () => {
    const j = ouvrir()
    const recu = vi.fn()
    j.abonner(recu)
    const [fait] = new Recit().projet().faits
    const [un] = j.ajouter([fait!])
    const [deux] = j.ajouter([{ ...fait!, a: fait!.a + 5000 }])
    expect(deux).toEqual(un)
    expect(j.lire('tdeck')).toHaveLength(1)
    expect(recu).toHaveBeenCalledOnce()
  })

  it('un identifiant déjà pris par un autre fait est refusé', () => {
    const j = ouvrir()
    const [fait] = new Recit().projet().faits
    j.ajouter([fait!])
    expect(attraper(() => j.ajouter([{ ...fait!, donnees: { nom: 'Autre', dossier: 'C:\\x', branche: 'main', chef: 'codex' } } as NouvelEvenement]))).toEqual(refus('identifiant_reutilise'))
  })

  it('tout ou rien : un fait refusé n’en laisse passer aucun, ni message', () => {
    const j = ouvrir()
    const faits = chaineMaquette().faits.slice(0, 5)
    expect(() => j.ajouter([...faits, { ...faits[0]!, id: 'z', type: 'inconnu' } as unknown as NouvelEvenement], [message('m')])).toThrow('type inconnu')
    j.ajouter([faits[0]!])
    expect(() => j.ajouter([faits[1]!, { ...faits[2]!, id: faits[0]!.id } as NouvelEvenement], [message('m')])).toThrow(ErreurJournal)
    expect(j.lire('tdeck')).toHaveLength(1)
    expect(j.messagesNonLus('@lynx')).toEqual([])
  })

  it.each<[string, Partial<NouvelEvenement>, string]>([
    ['étape sans repère', { type: 'etape.retiree', donnees: {} }, 'etapeId manque'],
    ['déclaration de l’app', { source: 'declare', acteur: 'app' }, 'seul un agent'],
    ['agent qui se fait passer pour Tony', { source: 'toi', acteur: '@lynx' }, 'contredisent'],
    ['champ en trop', { donnees: { texte: 'a', autre: 1 } as never }, 'refusé'],
    ['fenêtre sans IA', { type: 'fenetre.ouverte', fenetreId: 'f', donnees: { dossier: 'C:\\', outil: 'claude' } }, 'ia et role'],
  ])('refuse : %s', (_n, change, raison) => {
    const j = ouvrir()
    const bon = { id: 'i', a: 1, projetId: 'p', type: 'erreur', acteur: 'app', source: 'constate', donnees: { texte: 'a' } }
    expect(() => j.ajouter([{ ...bon, ...change } as NouvelEvenement])).toThrow(raison)
  })

  it('masque les secrets avant d’écrire : rien dans le fichier', () => {
    const j = ouvrir()
    const secret = 'sk-ant-api03-SECRETSECRETSECRET'
    const base = { a: 1, projetId: 'p', acteur: '@a', source: 'declare' as const }
    j.ajouter([{ ...base, id: '1', type: 'erreur', resume: `clé ${secret}`, donnees: { texte: secret } }], [{ ...message('m'), sujet: secret, texte: secret }])
    j.fermer()
    expect(readFileSync(fichier).includes('SECRETSECRET')).toBe(false)
  })

  it('l’historique ne se modifie ni ne s’efface', () => {
    const j = ouvrir()
    j.ajouter(new Recit().projet().faits)
    j.fermer()
    const db = new DatabaseSync(fichier)
    expect(() => db.exec("UPDATE evenement SET acteur = 'x'")).toThrow('ajout seul')
    expect(() => db.exec('DELETE FROM evenement')).toThrow('ajout seul')
    db.close()
  })
})

describe('consulter', () => {
  it('cherche sans accents ni majuscules, et sans interpréter ce qui est tapé', () => {
    const j = ouvrir()
    const r = new Recit().projet().phase('p', 'P').etape('p', 'e', 'E').ouvrir('e', '@a').rendre('e', '@a', null, 'Vérification des Écrans')
    j.ajouter(r.faits)
    expect(j.chercher('tdeck', 'verif ecran')).toHaveLength(1)
    expect(j.chercher('autre', 'verif')).toEqual([])
    for (const piege of ['"', 'a" OR "b', 'NEAR(', '*', "'; DROP TABLE evenement; --", '']) expect(() => j.chercher('tdeck', piege)).not.toThrow()
  })

  it('l’historique d’une case suit les fenêtres rattachées après coup', () => {
    const j = ouvrir()
    const r = new Recit().projet().phase('p', 'P').etape('p', 'bonne', 'B').etape('p', 'fausse', 'F').ouvrir('fausse', '@a').finTour('@a')
    r.dire('correction', 'toi', {}, { fenetreId: '@a', etapeId: 'bonne' })
    j.ajouter(r.faits)
    const etat = j.etat('tdeck')
    expect(j.historique(etat, 'tdeck', 'bonne').map((e) => e.type)).toEqual(['correction', 'tour.fini', 'tour.commence', 'fenetre.ouverte', 'etape.creee'])
    expect(j.historique(etat, 'tdeck', 'fausse').map((e) => e.type)).toEqual(['etape.creee'])
  })
})

it('une IA ajoutée par Tony est gardée comme les autres', () => {
  const j = ouvrir()
  j.ajouter(new Recit().projet().phase('p', 'P').etape('p', 'e', 'E').ouvrir('e', '@a', 'deepseek').ouvrir('e', '@b', 'ollama-qwen', 'controle').faits)
  expect([...j.etat('tdeck').fenetres.values()].map((f) => [f.ia, f.outil])).toEqual([['deepseek', 'claude'], ['ollama-qwen', 'claude']])
})

describe('messages entre agents', () => {
  it('gardés dans l’ordre, lus une fois, jamais en double', () => {
    const j = ouvrir()
    j.ajouter([], [message('1'), message('2'), message('3', '@onyx')])
    j.ajouter([], [message('1')])
    expect(j.messagesNonLus('@lynx').map((m) => m.id)).toEqual(['1', '2'])
    j.marquerLus(['1'], 5)
    j.fermer()
    expect(ouvrir().messagesNonLus('@lynx').map((m) => m.id)).toEqual(['2'])
  })
})

describe('abonnés', () => {
  it('tous voient tout dans l’ordre, même si l’un d’eux écrit à son tour', () => {
    const j = ouvrir()
    const [a, b, c] = chaineMaquette().faits
    const vus: number[][] = [[], []]
    j.abonner((l) => { vus[0]!.push(...l.map((e) => e.seq)); if (l[0]!.seq === 1) j.ajouter([b!]) })
    j.abonner((l) => vus[1]!.push(...l.map((e) => e.seq)))
    j.ajouter([a!])
    j.ajouter([c!])
    expect(vus).toEqual([[1, 2, 3], [1, 2, 3]])
  })

  it('la faute de l’un n’empêche ni l’écriture ni les autres', () => {
    const fautes: unknown[] = []
    const j = Journal.ouvrir(fichier, (e) => fautes.push(e))
    ouverts.push(j)
    const recu = vi.fn()
    j.abonner(() => { throw new Error('écran cassé') })
    j.abonner(recu)
    expect(j.ajouter(new Recit().projet().faits)).toHaveLength(1)
    expect(recu).toHaveBeenCalledOnce()
    expect(fautes).toHaveLength(1)
  })
})

describe('arrêt et reprise', () => {
  it('au démarrage, les fenêtres restées ouvertes passent à « Interrompu », une seule fois', () => {
    const j = ouvrir()
    j.ajouter(chaineMaquette().faits)
    expect(j.constaterArret(99).map((e) => e.fenetreId)).toEqual(['@chef', '@lynx', '@onyx', '@slate', '@raven'])
    expect(j.constaterArret(100)).toEqual([])
    const etat = j.etat('tdeck')
    expect(['p91', 'p92', 'p95'].map((id) => etatEtape(etat, id)!.nom)).toEqual(['interrompu', 'interrompu', 'a_venir'])
    // Reprise puis nouvel arrêt : c'est un autre fait, il est bien noté.
    j.ajouter(new Recit().dire('reprise', 'toi', {}, { fenetreId: '@onyx', id: 'r1' }).faits)
    expect(j.constaterArret(101)).toHaveLength(1)
  })

  it('app tuée 20 fois en pleine écriture : rien de validé n’est perdu', { timeout: 120_000 }, async () => {
    const programme = path.join(import.meta.dirname, 'ecrivain.ts')
    let dernier = 0
    for (let i = 0; i < 20; i++) {
      const p = spawn(process.execPath, ['--no-warnings', programme, fichier, String(i)], { stdio: ['ignore', 'pipe', 'inherit'] })
      let sortie = ''
      p.stdout.on('data', (d) => (sortie += d))
      await vi.waitFor(() => expect(sortie).toContain('\n'), { timeout: 10_000, interval: 2 })
      await new Promise((r) => setTimeout(r, Math.random() * 60))
      p.kill('SIGKILL')
      await new Promise((r) => p.on('close', r))
      const valides = sortie.split('\n').slice(0, -1).map(Number)
      const j = ouvrir()
      const seqs = j.lire('coupure').map((e) => e.seq)
      expect(seqs).toEqual(expect.arrayContaining(valides.slice(-50)))
      expect(seqs.length).toBeGreaterThanOrEqual(dernier + valides.length)
      // Un lot est entier ou absent, et chaque fait a son message.
      expect(seqs.length % 3).toBe(0)
      expect(j.messagesNonLus('x')).toHaveLength(seqs.length / 3)
      dernier = seqs.length
      j.fermer()
    }
    expect(dernier).toBeGreaterThan(100)
  })

  it('une seconde app ne peut pas ouvrir le même journal', () => {
    ouvrir()
    const code = `import('${new URL('../src/principal/journal.ts', import.meta.url).href}').then(({Journal})=>{try{Journal.ouvrir(process.argv[1]);console.log('ouvert')}catch(e){console.log(e.raison)}})`
    expect(execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code, fichier], { encoding: 'utf8' }).trim()).toBe('deja_ouvert')
  })

  it('un journal fermé refuse clairement', () => {
    const j = ouvrir()
    j.fermer()
    j.fermer()
    expect(attraper(() => j.projets())).toEqual(refus('ferme'))
    expect(attraper(() => j.ajouter([]))).toEqual(refus('ferme'))
  })
})

describe('fichier étranger, récent ou abîmé', () => {
  it('ne touche pas à la base d’un autre programme', () => {
    const autre = path.join(dossier, 'autre.db')
    const db = new DatabaseSync(autre)
    db.exec('CREATE TABLE client (nom TEXT)')
    db.close()
    const avant = readFileSync(autre)
    expect(attraper(() => ouvrir(autre))).toEqual(refus('autre_programme'))
    expect(readFileSync(autre).equals(avant)).toBe(true)
  })

  it('refuse le journal d’une version plus récente', () => {
    ouvrir().fermer()
    const db = new DatabaseSync(fichier)
    db.exec('PRAGMA user_version = 2')
    db.close()
    expect(attraper(() => ouvrir())).toEqual(refus('trop_recent'))
  })

  it('une ligne d’un format inconnu est comptée, pas devinée', () => {
    const j = ouvrir()
    j.ajouter(new Recit().projet().phase('p', 'P').faits)
    j.fermer()
    const db = new DatabaseSync(fichier)
    db.exec("INSERT INTO evenement (id, version, a, projet_id, type, acteur, source) VALUES ('futur', 9, 1, 'tdeck', 'nouveau', 'app', 'constate')")
    db.close()
    const k = ouvrir()
    expect(k.lire('tdeck')).toHaveLength(2)
    expect(k.illisibles).toBe(1)
  })

  it('abîmé : le dit, puis repart de la dernière sauvegarde saine sans rien effacer', () => {
    const copies = path.join(dossier, 'copies')
    const j = ouvrir()
    j.ajouter(chaineMaquette().faits)
    const etat = j.etat('tdeck')
    j.sauvegarder(copies, new Date(2026, 11, 24))
    const recente = j.sauvegarder(copies, new Date(2026, 11, 25))
    j.fermer()
    writeFileSync(recente, 'sauvegarde illisible')
    const octets = readFileSync(fichier)
    octets.fill(0xaa, 4096, 40_960)
    writeFileSync(fichier, octets)
    expect(attraper(() => ouvrir())).toEqual(refus('abime'))
    const r = restaurer(fichier, copies, 7)
    expect(r?.sauvegarde).toContain('2026-12-24')
    expect(existsSync(r!.misDeCote)).toBe(true)
    expect(ouvrir().etat('tdeck')).toEqual(etat)
  })

  it('restauration coupée juste avant la fin : le journal ne repart pas vide', () => {
    const j = ouvrir()
    j.ajouter(new Recit().projet().faits)
    const copie = j.sauvegarder(path.join(dossier, 'copies'), new Date(2026, 11, 24))
    j.fermer()
    renameSync(copie, `${fichier}.tmp`)
    renameSync(fichier, `${fichier}.abime-1`)
    expect(ouvrir().projets()).toEqual(['tdeck'])
  })

  it('sans sauvegarde saine, ne touche à rien', () => {
    ouvrir().fermer()
    const avant = readFileSync(fichier)
    expect(restaurer(fichier, path.join(dossier, 'absent'), 1)).toBeNull()
    expect(readFileSync(fichier).equals(avant)).toBe(true)
  })
})

describe('sauvegardes', () => {
  it('en garde 14, et celles des mises à jour en plus', () => {
    const copies = path.join(dossier, 'copies')
    const j = ouvrir()
    j.ajouter(chaineMaquette().faits)
    j.sauvegarder(copies, new Date(2026, 10, 30), 'maj')
    for (let jour = 1; jour <= 17; jour++) {
      j.sauvegarder(copies, new Date(2026, 11, jour))
      j.ajouter([{ id: `s${jour}`, a: jour, projetId: 'tdeck', type: 'erreur', acteur: 'app', source: 'constate', donnees: { texte: 'x' } }])
    }
    expect(sauvegardes(copies)).toHaveLength(14)
    expect(sauvegardes(copies).at(-1)).toContain('2026-12-04')
    expect(readdirSync(copies).filter((n) => !n.startsWith('journal-'))).toEqual([expect.stringMatching(/^avant-maj-2026-11-30-\d+\.db$/)])
    const copie = Journal.ouvrir(sauvegardes(copies)[0]!)
    expect(copie.etat('tdeck').etapes.size).toBe(45)
    copie.fermer()
  })
})

it('reste rapide : 25 000 événements relus et recalculés', { timeout: 60_000 }, () => {
  const j = ouvrir()
  const faits: NouvelEvenement[] = []
  for (let i = 0; faits.length < 25_000; i++) faits.push(...new Recit(`p${i % 3}`).faits, ...chaineMaquette().faits.map((e): NouvelEvenement => ({ ...e, id: `${i}-${e.id}`, projetId: 'gros', ...(e.phaseId ? { phaseId: `${i}${e.phaseId}` } : {}), ...(e.etapeId ? { etapeId: `${i}${e.etapeId}` } : {}), ...(e.fenetreId ? { fenetreId: `${i}${e.fenetreId}` } : {}) }) as NouvelEvenement))
  j.ajouter(faits)
  const debut = performance.now()
  const etat = j.etat('gros')
  const ms = performance.now() - debut
  console.log(`relire et recalculer ${etat.seq} événements : ${ms.toFixed(0)} ms, ${etat.etapes.size} étapes`)
  expect(ms).toBeLessThan(3000)
  const e: Evenement = { ...(j.lire('gros').at(-1) as Evenement), seq: etat.seq + 1 }
  const d2 = performance.now()
  for (let i = 0; i < 100; i++) appliquer(etat, { ...e, seq: etat.seq + 1 + i })
  console.log(`un événement en direct : ${((performance.now() - d2) / 100).toFixed(2)} ms`)
})
