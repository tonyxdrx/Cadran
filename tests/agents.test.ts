/** Les agents vus de l'app : un silence, un quota épuisé ou une longue pause ne doivent ni bloquer le projet, ni brûler des jetons. */
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Agents } from '../src/principal/agents.ts'
import type { Chaine } from '../src/principal/chaine.ts'
import { Journal } from '../src/principal/journal.ts'
import type { Suivi } from '../src/principal/terminaux.ts'
import { aUneCommande, programmes } from '../src/terminaux/en-cours.ts'

const MIN = 60_000
let dossier: string
let journal: Journal
let agents: Agents
let ouverts: { args: string[]; ecrits: string[]; jeton: string; suivi: Suivi }[]
let appels: unknown[][]
let fenetre: { session: string | null; muette: boolean; derniereFin: string | null; jusqua: number | null }
let commande: boolean

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  dossier = mkdtempSync(path.join(os.tmpdir(), 'agents-'))
  journal = Journal.ouvrir(path.join(dossier, 'j.db'))
  ouverts = []
  appels = []
  fenetre = { session: null, muette: false, derniereFin: null, jusqua: null }
  commande = false
  agents = new Agents({
    journal, relais: 'relais', parRelais: false, port: () => 1, trouver: () => '/bin/outil', accord: () => 'jamais', reglagesClaude: () => ({ reglages: 'r', outilsMcp: 'o' }),
    sansGitBash: () => false, cle: () => undefined, maison: () => dossier, memoireLibre: () => 2 ** 40, commandeEnCours: async () => commande, surErreur: (e) => { throw e },
    terminaux: {
      ouvrir: (_id, d, suivi) => {
        const o = { args: [...d.args], ecrits: [] as string[], jeton: d.env['TDECK_JETON']!, suivi }
        ouverts.push(o)
        return { pid: 7, ecrire: (t: string) => (o.ecrits.push(t), true), redimensionner: () => {}, fermer: async () => true } as never
      },
    },
  })
})
afterEach(async () => {
  await agents.toutFermer()
  journal.fermer()
  rmSync(dossier, { recursive: true, force: true })
  vi.useRealTimers()
})

const chaine = {
  projetId: 'p',
  get etat() { return { projet: { dossier }, fenetres: new Map([['f', fenetre]]) } },
  sessionConnue: (_: string, s: string) => void (fenetre.session = s),
  tourCommence: () => void Object.assign(fenetre, { derniereFin: null, muette: false }),
  tourFini: (_: string, fin: string, o: { jusqua?: number }) => (appels.push(['tourFini', fin]), void Object.assign(fenetre, { derniereFin: fin, jusqua: o.jusqua ?? null })),
  sansNouvelles: () => void appels.push(['sansNouvelles']),
  agentFige: () => (appels.push(['agentFige']), void (fenetre.muette = true)),
  relance: () => void appels.push(['relance']),
  noterJetons: (...a: unknown[]) => void appels.push(['jetons', ...a.slice(1)]),
  consigneNeuve: () => 'CONSIGNE NEUVE',
  approuve: () => {}, demanderApprobation: () => {},
} as unknown as Chaine

const lancer = async (role: 'chef' | 'realisation' = 'realisation', outil: 'claude' | 'antigravity' = 'claude'): Promise<void> => {
  agents.lanceur(() => chaine).lancer({ fenetreId: 'f', nom: '@a', ia: { id: outil, nom: 'X', outil }, role, dossier, consigne: 'VAS-Y' })
  // Le port se demande au système : ce temps-là est réel.
  for (let i = 0; i < 200 && ouverts.length === 0; i++) await vi.advanceTimersByTimeAsync(1).then(() => new Promise((ok) => setImmediate(ok)))
  await alerte('UserPromptSubmit', { prompt: 'x' })
}
const alerte = (nom: string, plus: object = {}, outil = 'claude'): Promise<string> =>
  agents.interlocuteur(ouverts.at(-1)!.jeton)!.alerte(outil, outil === 'claude' ? { hook_event_name: nom, session_id: 's1', transcript_path: null, ...plus } : plus, new AbortController().signal)
const message = (id: string): void => void journal.ajouter([], [{ id, projetId: 'p', de: 'app', vers: 'f', sujet: 's', texte: 't', a: 1 }])
const reveiller = (): void => agents.lanceur(() => chaine).reveiller('f')

test('silencieux avec une commande en route : on le laisse travailler, même dix minutes', async () => {
  await lancer()
  commande = true
  await vi.advanceTimersByTimeAsync(20 * MIN)
  expect(ouverts).toHaveLength(1)
  expect(appels).toEqual([])
  expect(agents.activites).toEqual([['f', 'Une longue commande tourne']])
})
test('vraiment figé : relancé une fois par l’app, puis signalé au chef, sans insister', async () => {
  await lancer()
  await vi.advanceTimersByTimeAsync(6 * MIN)
  expect(appels.filter((x) => x[0] !== 'jetons')).toEqual([['relance']])
  expect(ouverts).toHaveLength(2)
  expect(ouverts[1]!.args).toEqual(expect.arrayContaining(['--resume', 's1']))
  expect(ouverts[1]!.args.at(-1)).toContain('continue là où tu en étais')
  await alerte('UserPromptSubmit', { prompt: 'x' })
  await vi.advanceTimersByTimeAsync(20 * MIN)
  expect(appels.filter((x) => x[0] !== 'jetons')).toEqual([['relance'], ['agentFige']])
  expect(ouverts).toHaveLength(2)
})
test('commande bloquée depuis plus d’une demi-heure : elle ne protège plus l’agent', async () => {
  await lancer()
  commande = true
  await vi.advanceTimersByTimeAsync(40 * MIN)
  expect(appels).toContainEqual(['relance'])
})
test('silencieux avec un quota épuisé : il attend le quota, on ne le relance pas', async () => {
  await lancer()
  agents.noterQuotas('claude', [{ utilise: 100, fenetre: '5h', jusqua: Date.now() + 60 * MIN }])
  await vi.advanceTimersByTimeAsync(6 * MIN)
  expect(appels.filter((x) => x[0] !== 'jetons')).toEqual([['tourFini', 'quota']])
  expect(ouverts).toHaveLength(1)
})
test('quota épuisé : aucun réveil avant l’heure, puis le programme repart sans toucher au menu ouvert', async () => {
  await lancer()
  agents.noterQuotas('claude', [{ utilise: 100, fenetre: '5h', jusqua: Date.now() + 40 * MIN }])
  message('m1')
  await alerte('StopFailure', { error: 'rate_limit' })
  for (let i = 0; i < 20; i++) {
    reveiller()
    await vi.advanceTimersByTimeAsync(MIN)
  }
  expect(ouverts).toHaveLength(1)
  expect(ouverts[0]!.ecrits).toEqual([])
  await vi.advanceTimersByTimeAsync(21 * MIN)
  reveiller()
  await vi.advanceTimersByTimeAsync(5000)
  expect(ouverts[0]!.ecrits).toEqual([])
  expect(ouverts).toHaveLength(2)
  expect(ouverts[1]!.args).toEqual(expect.arrayContaining(['--resume', 's1']))
})

/** Une réponse d'Antigravity : c'est sa barre d'état qui donne la taille de la conversation. */
const reponse = (sorties: number, relus: number): Promise<string> =>
  agents.interlocuteur(ouverts.at(-1)!.jeton)!.alerte('antigravity-etat', { context_window: { total_output_tokens: sorties, current_usage: { input_tokens: 1000, cache_read_input_tokens: relus } } }, new AbortController().signal)
const agy = (nom: string, plus: object = {}): Promise<string> => alerte('', { hookEventName: nom, conversationId: 's1', transcriptPath: null, lastUserInput: 'x', ...plus }, 'antigravity')
const chefAuRepos = async (relus: number): Promise<void> => {
  await lancer('chef', 'antigravity')
  await agy('PreInvocation', { invocationNum: 0 })
  await reponse(500, relus)
  await agy('Stop', { fullyIdle: true })
}
test.each([
  ['longue pause, grosse conversation : à neuf', 150_000, 70, true],
  ['longue pause, petite conversation : on la garde', 20_000, 70, false],
  ['courte pause : on la garde', 150_000, 20, false],
  ['énorme, même sans pause : à neuf', 250_000, 5, true],
])('chef : %s', async (_, relus, minutes, neuf) => {
  await chefAuRepos(relus)
  expect(appels).toContainEqual(['jetons', { nombre: 1500, relus, sorties: 500, repos: false }])
  await vi.advanceTimersByTimeAsync(minutes * MIN)
  message('m1')
  reveiller()
  await vi.advanceTimersByTimeAsync(2000)
  if (!neuf) {
    expect(ouverts).toHaveLength(1)
    return expect(ouverts[0]!.ecrits.join('')).toContain('lire_messages')
  }
  expect(ouverts).toHaveLength(2)
  expect(ouverts[0]!.ecrits).toEqual([])
  expect(ouverts[1]!.args.at(-1)).toBe('CONSIGNE NEUVE')
  expect(ouverts[1]!.args).not.toContain('--conversation')
})

test('au repos : un retard du journal passe, une vraie consommation se voit, et sans réponse rien ne se note', async () => {
  await chefAuRepos(20_000)
  const notes = () => appels.filter((x) => x[0] === 'jetons').map((x) => (x[1] as { repos: boolean }).repos)
  await vi.advanceTimersByTimeAsync(2000)
  await reponse(600, 20_000)
  expect(notes()).toEqual([false, false])
  await vi.advanceTimersByTimeAsync(30 * MIN)
  await reponse(600, 20_000) // la barre d'état se répète : rien de neuf
  expect(notes()).toEqual([false, false])
  await reponse(700, 20_000)
  expect(notes()).toEqual([false, false, true])
})

test('il reparle après une relance et finit son tour : la fois suivante, l’app a de nouveau le droit de le relancer', async () => {
  await lancer()
  for (let i = 0; i < 2; i++) {
    await vi.advanceTimersByTimeAsync(6 * MIN)
    await alerte('UserPromptSubmit', { prompt: 'x' })
    await alerte('Stop', { last_assistant_message: 'Fait' })
    await alerte('UserPromptSubmit', { prompt: 'x' })
  }
  expect(appels.filter((x) => x[0] === 'relance')).toHaveLength(2)
  expect(appels).not.toContainEqual(['agentFige'])
})

test('une commande en route se voit dans les programmes de la fenêtre', () => {
  const p = (pid: number, parent: number, debut: number, nom: string) => ({ pid, parent, debut, nom })
  const base = [p(1, 0, 0, 'relais.exe'), p(2, 1, 100, 'claude.exe'), p(3, 2, 200, 'node.exe'), p(9, 0, 900_000, 'npm.exe')]
  expect(aUneCommande(base, 1, 0)).toBe(false)
  expect(aUneCommande([...base, p(4, 2, 600_000, 'conhost.exe')], 1, 0)).toBe(false)
  expect(aUneCommande([...base, p(4, 2, 600_000, 'conhost.exe'), p(5, 4, 600_100, 'powershell.exe')], 1, 0)).toBe(true)
})
test('les vrais programmes de ce PC se lisent, avec leur heure de départ', async () => {
  vi.useRealTimers()
  const p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' })
  const debut = Date.now()
  await new Promise((ok) => p.once('spawn', ok))
  const tous = (await programmes())!
  p.kill()
  const lui = tous.find((x) => x.pid === p.pid)!
  expect(lui.parent).toBe(process.pid)
  expect(Math.abs(lui.debut - debut)).toBeLessThan(5000)
  expect(aUneCommande(tous, process.pid, debut - 60_000)).toBe(true)
}, 30_000)
