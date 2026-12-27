import { expect, test } from 'vitest'
import { projet } from './fixtures/donnees.ts'
import { placer, type PhasePlacee } from '../src/ecran/placement.ts'
import { axe, depuisVisite, dire, dureeCourte, enJetons, enMarkdown, etatA, fenetresUtiles, nomPhase, phasePassee, prochainePhase, rangA, recitEtape, recitProjet, signeEtape, vagues, vueJauge } from '../src/ecran/vue.ts'
import { rejouer } from '../src/partage/etat.ts'

const faits = projet('a', 'TDeck', { probleme: true })
const etat = rejouer(faits)

test('les données de la maquette se rejouent sans contradiction', () => {
  expect(etat.anomalies).toBe(0)
  expect(rejouer(projet('b', 'X', { simple: 'travail' })).anomalies).toBe(0)
})
test('symboles de la maquette', () => {
  const s = (id: string): string => signeEtape(etat, id)
  expect(['p90', 'p91', 'p92', 'p94', 'p9n', 'x0', 'p95'].map(s)).toEqual(['done', 'wait', 'fail', 'cut', 'lost', 'wait', 'queue'])
  expect(fenetresUtiles(etat)[0]!.f.nom).toBe('@lynx')
})
test('phases : noms, repli, numéro suivant', () => {
  expect(phasePassee(etat, 'p7')).toBe(true)
  expect(phasePassee(etat, 'p9')).toBe(false)
  expect(nomPhase(etat, 'p7b')).toBe('7B Finitions')
  expect(prochainePhase(etat)).toBe('P10')
})
test('colonnes : après ce dont l’étape dépend, sans tourner en rond', () => {
  const e = (id: string, apres: string[]) => ({ ...etat.etapes.get('p90')!, id, apres })
  const v = vagues([e('a', []), e('b', ['a']), e('c', ['a', 'b']), e('d', ['ailleurs']), e('x', ['y']), e('y', ['x'])])
  expect([v.get('a'), v.get('b'), v.get('c'), v.get('d')]).toEqual([0, 1, 2, 0])
  expect(v.has('x') && v.has('y')).toBe(true)
})
test('le récit d’une étape commence par ce qui presse et ne montre pas le futur', () => {
  const r = recitEtape(etat, faits, 'p91')
  expect(r[0]).toMatchObject({ qui: '@lynx', quoi: 'demande ton accord', signe: 'wait' })
  const avant = etatA(faits, faits.findIndex((e) => e.type === 'controle.rendu' && e.etapeId === 'p91'))
  expect(recitEtape(avant, faits, 'p91').some((l) => /correction/.test(l.quoi))).toBe(false)
})
test('chaque fait se raconte sans « undefined »', () => {
  for (const f of faits) expect(JSON.stringify(dire(f))).not.toMatch(/undefined|null"/)
})
test('axe du temps : croissant, une longue pause ne l’écrase pas', () => {
  const a = axe(faits)
  expect(a.x.every((x, i) => i === 0 || x >= a.x[i - 1]!)).toBe(true)
  expect(a.x.at(-1)).toBe(100)
  expect(a.barres).toHaveLength(50)
  expect(rangA(a, 100)).toBe(faits.length)
  expect(rangA(a, -1)).toBe(0)
  for (const t of [0, 10, 50, 99]) {
    const r = rangA(a, t)
    expect(r === 0 || a.x[r - 1]! <= t).toBe(true)
    expect(r === faits.length || a.x[r]! > t).toBe(true)
  }
  expect(axe([]).barres.every((b) => b === 0)).toBe(true)
  expect(axe(faits.slice(0, 1)).x).toEqual([100])
})
test('placement : aucune case ne se chevauche, même avec cent étapes', () => {
  const etapes = Array.from({ length: 100 }, (_, i) => ({ id: `e${i}`, vague: i % 7, apres: i > 6 ? [`e${i - 7}`] : [], signe: 'done' as const, fenetres: i % 5 }))
  const phases: PhasePlacee[] = [{ id: 'a', pliee: true, etapes: [] }, { id: 'b', pliee: true, etapes: [] }, { id: 'c', pliee: true, etapes: [] }, { id: 'd', pliee: true, etapes: [] }, { id: 'e', pliee: false, etapes }, { id: 'f', pliee: false, etapes: [] }]
  const p = placer(phases, 600, null)
  const c = [...p.cases.values()]
  expect(c).toHaveLength(100)
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) expect(Math.abs(c[i]!.x - c[j]!.x) >= 206 || c[i]!.y + c[i]!.h <= c[j]!.y || c[j]!.y + c[j]!.h <= c[i]!.y).toBe(true)
  for (const x of c) expect(x.y >= 0 && x.y + x.h <= p.h && x.x + 206 <= p.l).toBe(true)
  expect(p.piles).toHaveLength(4)
  expect(placer(phases, 600, null)).toEqual(p)
  expect(placer([], 600, null).fin.x).toBe(12)
})
test('quotas : rythme, remise à zéro passée, relevé ancien', () => {
  const H = 3_600_000
  const t = 1e12
  expect(vueJauge({ utilise: 62, jusqua: t + 8_040_000 }, '5h', t, t)).toMatchObject({ pour: 62, ecoule: 55, allure: 'Plein dans 1 h 41 à ce rythme', signe: 'wait' })
  const midi = new Date(2026, 11, 24, 12, 0).getTime()
  const remise = (h: number, f: '5h' | 'semaine'): string => vueJauge({ utilise: 50, jusqua: midi + h * H }, f, midi, midi).remise
  expect(remise(2.5, '5h')).toBe('Remise à zéro à 14 h 30, dans 2 h 30 min 00 s')
  expect(remise(20, 'semaine')).toBe('Remise à zéro demain à 8 h 00, dans 20 h 00')
  expect(remise(92, 'semaine')).toBe('Remise à zéro lundi à 8 h 00, dans 3 j 20 h')
  expect(vueJauge({ utilise: 18, jusqua: t + 2.5 * H }, '5h', t, t).allure).toBe('Large marge, à utiliser')
  expect(vueJauge({ utilise: 80, jusqua: t - 1 }, '5h', t, t).pour).toBe(0)
  expect(vueJauge({ utilise: 10, jusqua: null }, 'semaine', t - 11 * 60_000, t).vieux).toBe(true)
  expect(vueJauge({ utilise: 100, jusqua: t + H }, '5h', t, t)).toMatchObject({ allure: 'Plein', signe: 'fail' })
  expect([dureeCourte(90 * 60_000), dureeCourte(50 * H), enJetons(4_100_000), enJetons(480_000), enJetons(12)]).toEqual(['1 h 30', '2 j 2 h', '4,1 M', '480 k', '12'])
})

test('historique : tout, puis par IA, par agent et Tony seul', () => {
  const tout = recitProjet(etat, faits)
  expect(tout.length).toBeGreaterThan(50)
  expect(tout[0]!.a).toBeGreaterThanOrEqual(tout.at(-1)!.a)
  const codex = recitProjet(etat, faits, 'ia:codex')
  expect(codex.length).toBeGreaterThan(0)
  expect(codex.length).toBeLessThan(tout.length)
  expect(new Set(recitProjet(etat, faits, 'agent:@lynx').map((l) => l.qui)).has('@lynx')).toBe(true)
  expect(recitProjet(etat, faits, 'toi').every((l) => l.qui === 'Toi')).toBe(true)
  const passe = etatA(faits, 30)
  expect(recitProjet(passe, faits).every((l) => l.a <= faits[29]!.a)).toBe(true)
})
test('depuis ta dernière visite : ce qui est fini, ce qui attend, rien si rien n’a bougé', () => {
  expect(depuisVisite(etat, faits, { seq: etat.seq, a: 0 })).toBeNull()
  const vu = depuisVisite(etat, faits, { seq: 0, a: 0 })!
  expect(vu.finies.length).toBe([...etat.etapes.values()].filter((e) => e.terminee && !e.retiree).length)
  expect(vu.lignes.some((l) => l.signe === 'wait')).toBe(true)
  expect(vu.lignes.every((l) => !l.etape?.terminee)).toBe(true)
})
test('export : chaque étape une fois, avec ses agents, sans trou', () => {
  const t = enMarkdown(etat, faits, (id) => id.toUpperCase(), faits.at(-1)!.a)
  for (const e of etat.etapes.values()) if (!e.retiree) expect(t.split('\n').filter((l) => l === `### ${e.code} ${e.titre}`)).toHaveLength(1)
  expect(t).toMatch(/@lynx \((CLAUDE|CODEX|ANTIGRAVITY)\)/)
  expect(t).not.toMatch(/undefined|null/)
})
