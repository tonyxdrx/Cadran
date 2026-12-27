import { expect, test } from 'vitest'
import { lireAntigravity, lireClaude, lireCodex } from '../src/adaptateurs/quotas.ts'
import { compteurAntigravity } from '../src/adaptateurs/suivi.ts'

// Textes relevés sous Windows le 25/12/2026.
const CLAUDE = `You are currently using your subscription to power your Claude Code usage

Current session: 60% used · 4h 11m of 5h · resets Dec 25, 7:40am (Europe/Paris)
Current week (all models): 22% used · day 4 of 7 · resets Dec 28, 9am (Europe/Paris)

What's contributing to your usage?`

test('Claude : session et semaine, avec leur remise à zéro', () => {
  const maintenant = new Date(2026, 11, 25, 6, 51).getTime()
  expect(lireClaude(CLAUDE, maintenant)).toEqual([
    { utilise: 60, fenetre: '5h', jusqua: new Date(2026, 11, 25, 7, 40).getTime() },
    { utilise: 22, fenetre: 'semaine', jusqua: new Date(2026, 11, 28, 9, 0).getTime() },
  ])
})
test('Claude : passage de l’année et de minuit', () => {
  expect(lireClaude('Current week (all models): 5% used · resets Jan 2, 12am', new Date(2026, 11, 30).getTime())[0]!.jusqua).toBe(new Date(2027, 0, 2).getTime())
  expect(lireClaude('Current session: 5% used · resets 2pm', new Date(2026, 11, 30, 11).getTime())[0]!.jusqua).toBe(new Date(2026, 11, 30, 14).getTime())
  expect(lireClaude('Current session: 5% used', 0)[0]!.jusqua).toBeNull()
})
test('Codex', () => {
  const r = { id: 2, result: { rateLimits: { primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 1798195884 }, secondary: { usedPercent: 39, windowDurationMins: 10080, resetsAt: 1798550182 } } } }
  expect(lireCodex(`{"id":1,"result":{}}\n{"method":"x"}\n${JSON.stringify(r)}\n`)).toEqual([
    { utilise: 0, fenetre: '5h', jusqua: 1798195884000 },
    { utilise: 39, fenetre: 'semaine', jusqua: 1798550182000 },
  ])
  expect(lireCodex('{"id":1,"result":{}}\n')).toEqual([])
})
test('Antigravity : le restant devient l’utilisé, sur le groupe Gemini', () => {
  const g = (name: string, r: number, reset?: string) => ({ name, buckets: [{ window: 'weekly', remaining_fraction: r, reset_time: reset }, { window: '5h', remaining_fraction: 1 }] })
  expect(lireAntigravity(JSON.stringify({ command: { data: { groups: [g('Claude and GPT models', 0.2), g('Gemini Models', 0.7, '2026-12-29T13:07:27Z')] } } }))).toEqual([
    { utilise: 30, fenetre: 'semaine', jusqua: Date.parse('2026-12-29T13:07:27Z') },
    { utilise: 0, fenetre: '5h', jusqua: null },
  ])
})

test('jetons d’Antigravity : chaque réponse une fois, la barre d’état se répète', () => {
  const etat = (sorties: number, entree = 1345): object => ({ agent_state: 'working', context_window: { total_input_tokens: 17157, total_output_tokens: sorties, current_usage: sorties === 0 ? null : { input_tokens: entree, output_tokens: 768, cache_creation_input_tokens: 0, cache_read_input_tokens: 11000 } } })
  const c = compteurAntigravity(false)
  expect([etat(0), etat(768), etat(768), etat(1536), etat(1536)].map((x) => c(x).nombre)).toEqual([0, 2113, 0, 2113, 0])
  // Conversation reprise : ce qui était déjà compté ne l'est pas deux fois.
  const r = compteurAntigravity(true)
  expect([etat(0), etat(1536), etat(1536), etat(2304)].map((x) => r(x).nombre)).toEqual([0, 0, 0, 2113])
  expect(c('n’importe quoi')).toMatchObject({ nombre: 0, relus: 0 })
  // Relus dans sa mémoire rapide : comptés à part, ils donnent la taille de la conversation.
  expect(c(etat(2304))).toEqual({ nombre: 2113, relus: 11000, sorties: 768, contexte: 13113 })
})
