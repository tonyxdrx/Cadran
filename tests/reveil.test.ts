import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DELAIS, empechement, Reveil, type Situation } from '../src/terminaux/reveil.ts'

const pret: Situation = { vivant: true, auRepos: true, accordOuvert: false, brouillon: false, nonLus: 1 }
const TEXTE = '\x1b[200~TDeck: 1 message(s), utilise lire_messages\x1b[201~'

function banc(depart: Partial<Situation> = {}) {
  const s: Situation = { ...pret, ...depart }
  const ecrits: string[] = []
  const surEchec = vi.fn()
  const r = new Reveil({ situation: () => s, ecrire: (t) => ecrits.push(t), surEchec })
  return { s, ecrits, surEchec, r }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  expect(vi.getTimerCount()).toBe(0) // aucune minuterie oubliée
  vi.useRealTimers()
})

describe('réveil', () => {
  it('écrit le texte, puis Entrée, et s’arrête au début du tour', () => {
    const { r, ecrits, surEchec } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme - 1)
    expect(ecrits).toEqual([])
    vi.advanceTimersByTime(1)
    expect(ecrits).toEqual([TEXTE])
    vi.advanceTimersByTime(DELAIS.avantEntree)
    expect(ecrits).toEqual([TEXTE, '\r'])
    r.tourCommence()
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toHaveLength(2)
    expect(surEchec).not.toHaveBeenCalled()
  })

  it('répète Entrée seule, jamais le texte, puis déclare l’échec une seule fois après 25 s', () => {
    const { r, ecrits, surEchec } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme + 24_999)
    expect(ecrits).toEqual([TEXTE, '\r', '\r', '\r', '\r'])
    expect(surEchec).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(surEchec).toHaveBeenCalledOnce()
    for (let i = 0; i < 5; i++) r.verifier()
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toHaveLength(5)
    expect(surEchec).toHaveBeenCalledOnce()
  })

  it('après un échec, un nouvel essai ne réécrit pas le texte déjà posé', () => {
    const { r, ecrits } = banc()
    r.verifier()
    vi.advanceTimersByTime(60_000)
    r.reessayer()
    vi.advanceTimersByTime(DELAIS.calme + DELAIS.avantEntree)
    expect(ecrits.filter((t) => t === TEXTE)).toHaveLength(1)
    expect(ecrits.at(-1)).toBe('\r')
    r.fermer()
  })

  it.each<[string, Partial<Situation>]>([
    ['mort', { vivant: false }],
    ['occupe', { auRepos: false }],
    ['accord', { accordOuvert: true }],
    ['brouillon', { brouillon: true }],
    ['rien', { nonLus: 0 }],
  ])('n’écrit rien si : %s', (nom, situation) => {
    const { r, s, ecrits } = banc(situation)
    expect(empechement(s)).toBe(nom)
    r.verifier()
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toEqual([])
  })

  it('renonce si la situation change pendant le calme, même sans prévenir', () => {
    const { r, s, ecrits } = banc()
    r.verifier()
    s.brouillon = true
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toEqual([])
    expect(r.phase).toBe('libre')
  })

  it('Tony commence à écrire après notre texte : plus aucune Entrée, et pas de fausse alerte', () => {
    const { r, s, ecrits, surEchec } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme)
    s.brouillon = true
    vi.advanceTimersByTime(10 * 60_000)
    expect(ecrits).toEqual([TEXTE])
    expect(surEchec).not.toHaveBeenCalled()
    r.tourCommence() // l'utilisateur a envoyé le tout
  })

  it('Tony efface tout : le réveil reprend depuis le début', () => {
    const { r, s, ecrits } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme)
    s.brouillon = true
    vi.advanceTimersByTime(5000)
    s.brouillon = false
    r.zoneVidee()
    vi.advanceTimersByTime(DELAIS.calme + DELAIS.avantEntree)
    expect(ecrits).toEqual([TEXTE, TEXTE, '\r'])
    r.tourCommence()
  })

  it('un menu d’accord s’ouvre : aucune Entrée, qui voudrait dire oui', () => {
    const { r, s, ecrits } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme)
    s.accordOuvert = true
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toEqual([TEXTE])
    r.fermer()
  })

  it('plusieurs messages en attente : un seul réveil, avec le bon nombre', () => {
    const { r, s, ecrits } = banc()
    for (let i = 1; i <= 5; i++) {
      s.nonLus = i
      r.verifier()
      vi.advanceTimersByTime(100)
    }
    vi.advanceTimersByTime(DELAIS.calme)
    expect(ecrits.filter((t) => t.includes('TDeck'))).toEqual([TEXTE.replace('1', '5')])
    r.tourCommence()
  })

  it('le programme s’arrête : plus rien n’est écrit', () => {
    const { r, s, ecrits } = banc()
    r.verifier()
    vi.advanceTimersByTime(DELAIS.calme)
    s.vivant = false
    vi.advanceTimersByTime(60_000)
    expect(ecrits).toEqual([TEXTE])
  })
})
