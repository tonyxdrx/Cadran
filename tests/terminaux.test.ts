import { fork, type ChildProcess } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Nouvelle } from '../src/partage/terminaux.ts'
import { Terminaux, type Poignee } from '../src/principal/terminaux.ts'
import { environnement } from '../src/terminaux/environnement.ts'
import { repondeur } from './repondeur.ts'

const lances: ChildProcess[] = []
const demarrer = () => {
  const p = fork(path.join(import.meta.dirname, 'processus-terminaux.ts'), { execArgv: ['--no-warnings'], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  lances.push(p)
  return {
    envoyer: (o: unknown) => void p.send(o as object),
    surNouvelle: (f: (n: Nouvelle) => void) => void p.on('message', (m) => f(m as Nouvelle)),
    surArret: (f: () => void) => void p.once('exit', () => f()),
    arreter: () => void p.kill(),
  }
}
afterEach(() => {
  for (const p of lances.splice(0)) p.kill('SIGKILL')
})

const demande = (code: string) => ({ relais: null, programme: process.execPath, args: ['-e', code], dossier: tmpdir(), env: environnement(process.env, {}), colonnes: 80, lignes: 24 })
const suivre = () => {
  const s = { texte: '', fins: [] as [number | null, string | undefined][] }
  const lien: { p?: Poignee } = {}
  const repondre = repondeur((t) => void lien.p?.ecrire(t))
  return { s, lien, suivi: { surTexte: (t: string) => ((s.texte += t), repondre(t)), surFin: (c: number | null, e?: string) => void s.fins.push([c, e]) } }
}
const ECHO = `process.stdin.setRawMode(true);process.stdout.write('pret');process.stdin.on('data',d=>process.stdout.write('['+d+']'))`

it('écrit, lit les accents, redimensionne et ferme', async () => {
  const t = new Terminaux(demarrer)
  const { s, lien, suivi } = suivre()
  const p = (lien.p = t.ouvrir('a', demande(ECHO), suivi))
  await expect.poll(() => s.texte, { timeout: 10_000 }).toContain('pret')
  p.redimensionner(100, 30)
  p.ecrire('é€🎉')
  // La console peut livrer les signes en plusieurs fois : seul l'ordre compte.
  await expect.poll(() => s.texte.replaceAll('][', ''), { timeout: 10_000 }).toContain('[é€🎉]')
  expect(p.pid).toBeGreaterThan(0)
  expect(await p.fermer()).toBe(true)
  await expect.poll(() => s.fins.length).toBe(1)
  expect(p.ecrire('x')).toBe(false)
  expect(t.ouvertes).toBe(0)
  await t.fermer()
}, 20_000)

it('garde tout le texte d’un agent bavard, et l’annonce avant la fin', async () => {
  const t = new Terminaux(demarrer)
  const { s, lien, suivi } = suivre()
  let texteALaFin = ''
  lien.p = t.ouvrir('a', demande(`for(let i=0;i<20000;i++)console.log('ligne '+i)`), { ...suivi, surFin: (c) => ((texteALaFin = s.texte), suivi.surFin(c)) })
  await expect.poll(() => s.fins, { timeout: 15_000 }).toEqual([[0, undefined]])
  expect(texteALaFin.match(/ligne \d+/g)?.length).toBe(20_000)
  await t.fermer()
}, 20_000)

it('dit pourquoi une ouverture est refusée', async () => {
  const t = new Terminaux(demarrer)
  const { s, suivi } = suivre()
  t.ouvrir('a', { ...demande(''), programme: 'pas-complet' }, suivi)
  await expect.poll(() => s.fins.length, { timeout: 10_000 }).toBe(1)
  expect(s.fins[0]![0]).toBeNull()
  expect(s.fins[0]![1]).toContain('Chemin complet')
  await t.fermer()
}, 20_000)

it('processus tombé : chaque fenêtre est finie une fois, une fermeture en cours aboutit, et on peut rouvrir', async () => {
  const t = new Terminaux(demarrer)
  const a = suivre()
  const b = suivre()
  const pa = (a.lien.p = t.ouvrir('a', demande(ECHO), a.suivi))
  b.lien.p = t.ouvrir('b', demande(ECHO), b.suivi)
  expect(() => t.ouvrir('a', demande(ECHO), a.suivi)).toThrow('déjà ouverte')
  await expect.poll(() => a.s.texte + b.s.texte, { timeout: 10_000 }).toContain('pret')
  lances[0]!.kill('SIGKILL')
  const fermeture = pa.fermer()
  expect(await fermeture).toBe(true)
  await expect.poll(() => b.s.fins.length).toBe(1)
  expect(a.s.fins).toHaveLength(1)
  expect(a.s.fins[0]![0]).toBeNull()
  const c = suivre()
  c.lien.p = t.ouvrir('a', demande(ECHO), c.suivi)
  await expect.poll(() => c.s.texte, { timeout: 10_000 }).toContain('pret')
  expect(await t.fermer()).toBe(true)
  expect(() => t.ouvrir('z', demande(''), c.suivi)).toThrow('se ferme')
}, 30_000)
