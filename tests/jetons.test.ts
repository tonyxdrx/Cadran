/** Le compte des jetons : rien d'oublié, rien compté deux fois. */
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { lecteurClaude, lecteurCodex, SuiviSousAgents, type FaitJournal } from '../src/adaptateurs/suivi.ts'

const jetons = (faits: FaitJournal[]) => faits.flatMap((f) => (f.genre === 'jetons' ? [f] : []))
const somme = (faits: FaitJournal[]) => jetons(faits).reduce((s, f) => ({ neufs: s.neufs + f.nombre, relus: s.relus + f.relus, sorties: s.sorties + f.sorties }), { neufs: 0, relus: 0, sorties: 0 })
const claude = (id: string, sorties: number, relus = 50_000, entree = 3, ecrits = 1000) => ({ type: 'assistant', message: { id, content: [], usage: { input_tokens: entree, cache_creation_input_tokens: ecrits, cache_read_input_tokens: relus, output_tokens: sorties } } })
const codex = (total: [number, number, number], derniere: [number, number, number]) => {
  const u = ([i, c, o]: [number, number, number]) => ({ input_tokens: i, cached_input_tokens: c, output_tokens: o, total_tokens: i + o })
  return { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: u(total), last_token_usage: u(derniere) } } }
}

test('Claude : la dernière ligne d’une réponse fait foi, même quand deux réponses se croisent', () => {
  const lire = lecteurClaude()
  const faits = [claude('m1', 2), claude('m1', 2), claude('m2', 1), claude('m1', 800), claude('m2', 400), claude('m2', 400)].flatMap(lire)
  expect(somme(faits)).toEqual({ neufs: 2 * 1003 + 1200, relus: 100_000, sorties: 1200 })
  expect(jetons(faits).at(-1)!.contexte).toBe(50_000 + 1003 + 400)
})

test('Codex : l’écart entre deux totaux, un relevé répété ne compte pas, un relevé manqué si', () => {
  const lire = lecteurCodex()
  const faits = [
    codex([1000, 0, 100], [1000, 0, 100]),
    codex([1000, 0, 100], [1000, 0, 100]),
    // Une réponse entre les deux n'a pas laissé de relevé.
    codex([6000, 3000, 400], [3000, 2000, 150]),
  ].flatMap(lire)
  expect(somme(faits)).toEqual({ neufs: 3000 + 400, relus: 3000, sorties: 400 })
  expect(jetons(faits).at(-1)!.contexte).toBe(3150)
})

test('Codex : conversation reprise ou total reparti de zéro, seule la dernière réponse compte', () => {
  const lire = lecteurCodex()
  expect(somme(lire(codex([90_000, 80_000, 9000], [2000, 1500, 100])))).toEqual({ neufs: 600, relus: 1500, sorties: 100 })
  expect(somme(lire(codex([500, 0, 50], [500, 0, 50])))).toEqual({ neufs: 550, relus: 0, sorties: 50 })
})

const dossiers: string[] = []
afterEach(() => { for (const d of dossiers.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
const ligne = (o: unknown): string => `${JSON.stringify(o)}\n`

test.each([[true, 1003 + 10 + (1003 + 20)], [false, 1003 + 20]])('Claude : ses sous-agents comptent aussi (conversation neuve : %s)', async (neuve, attendu) => {
  const d = mkdtempSync(path.join(tmpdir(), 'jetons é '))
  dossiers.push(d)
  const sous = path.join(d, 'conv', 'subagents')
  mkdirSync(path.join(sous, 'workflows', 'w1'), { recursive: true })
  writeFileSync(path.join(sous, 'agent-a.jsonl'), ligne(claude('a', 10)))
  const faits: FaitJournal[] = []
  const s = new SuiviSousAgents(path.join(d, 'conv.jsonl'), (f) => faits.push(f), neuve)
  await s.lire()
  writeFileSync(path.join(sous, 'workflows', 'w1', 'agent-b.jsonl'), '')
  await s.lire()
  appendFileSync(path.join(sous, 'workflows', 'w1', 'agent-b.jsonl'), ligne(claude('b', 20)))
  await s.lire()
  s.arreter()
  expect(somme(faits).neufs).toBe(attendu)
})

test('Claude : sans sous-agent, le dossier n’existe pas, et rien ne lève', async () => {
  const s = new SuiviSousAgents(path.join(tmpdir(), 'nulle-part', 'conv.jsonl'), () => { throw new Error('rien à compter') }, true)
  await s.lire()
  s.arreter()
})
