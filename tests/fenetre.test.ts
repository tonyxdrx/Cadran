import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { environnement } from '../src/terminaux/environnement.ts'
import { Fenetre, LigneTropLongue, tailleLigne } from '../src/terminaux/fenetre.ts'
import { repondeur } from './repondeur.ts'

/** Un programme met plus d'une seconde à démarrer quand le PC est occupé. */
const PATIENCE = { timeout: 10_000 }

function ouvrir(code: string, ...args: string[]) {
  let texte = ''
  const surFin = vi.fn()
  const repondre = repondeur((t) => void f.ecrire(t))
  const f: Fenetre = new Fenetre({
    relais: null, programme: process.execPath, args: ['-e', code, ...args], dossier: tmpdir(),
    env: environnement(process.env, {}), colonnes: 100, lignes: 30, surTexte: (t) => ((texte += t), repondre(t)), surFin,
  })
  return { f, surFin, texte: () => texte }
}

describe('fenêtre', () => {
  it('rend le texte et le code de fin, une seule fois', { timeout: 15_000 }, async () => {
    const { f, surFin, texte } = ouvrir('console.log(process.argv[1]); process.exit(7)', 'été "x" & 日本')
    await vi.waitFor(() => expect(surFin).toHaveBeenCalled(), PATIENCE)
    expect(texte()).toContain('été "x" & 日本')
    expect(surFin.mock.calls).toEqual([[7]])
    expect(f.vivante).toBe(false)
  })

  it('après la fin, écrire, redimensionner et fermer ne font rien et ne lèvent rien', { timeout: 15_000 }, async () => {
    const { f, surFin } = ouvrir('0')
    await vi.waitFor(() => expect(surFin).toHaveBeenCalled(), PATIENCE)
    expect(f.ecrire('x'.repeat(100_000))).toBe(false)
    f.redimensionner(80, 20)
    expect(await f.fermer()).toBe(true)
    expect(surFin).toHaveBeenCalledOnce()
  })

  it('fermer plusieurs fois à la fois', async () => {
    const { f, surFin } = ouvrir('setInterval(()=>{},1000)')
    expect(await Promise.all([f.fermer(), f.fermer(), f.fermer()])).toEqual([true, true, true])
    expect(surFin).toHaveBeenCalledOnce()
  })

  it('un outil qui refuse de finir est arrêté quand même', { timeout: 15_000 }, async () => {
    const { f, texte } = ouvrir("process.on('SIGHUP',()=>{});console.log('pret');setInterval(()=>{},1000)")
    await vi.waitFor(() => expect(texte()).toContain('pret'), PATIENCE)
    expect(await f.fermer()).toBe(true)
  })

  it('refuse une ligne trop longue au lieu de la couper', () => {
    expect(() => ouvrir('0', '"'.repeat(17_000))).toThrow(LigneTropLongue)
    expect(tailleLigne(['a"b\\'])).toBe(9)
  })

  it('nettoie les variables héritées', () => {
    expect(environnement({ Path: 'p', CLAUDE_CODE_CHILD_SESSION: '1', TDECK_JETON: 'ancien', vide: undefined }, { TDECK_JETON: 'neuf' })).toEqual({ Path: 'p', TDECK_JETON: 'neuf' })
  })
})
