import { describe, expect, it } from 'vitest'
import { brouillonApres } from '../src/terminaux/brouillon.ts'

const suite = (...touches: string[]): boolean => touches.reduce((avant, t) => brouillonApres(avant, t), false)

describe('brouillon de Tony', () => {
  it('Antigravity : Ctrl+C ne vide pas la zone, Entrée oui', () => {
    expect(brouillonApres(brouillonApres(false, 'abc', false), '\x03', false)).toBe(true)
    expect(brouillonApres(true, '\r', false)).toBe(false)
  })

  it.each<[string, string[], boolean]>([
    ['une lettre', ['b'], true],
    ['une phrase envoyée', ['bonjour', '\r'], false],
    ['une phrase envoyée puis une autre commencée', ['a\rb'], true],
    ['effacée par Ctrl+C', ['bonjour', '\x03'], false],
    ['accents et emoji', ['é🙂'], true],
    ['une ligne ajoutée par Alt+Entrée', ['a', '\x1b\r'], true],
    ['Alt+Entrée seule', ['\x1b\r'], true],
    ['Ctrl+J', ['\n'], true],
    ['un collage', ['\x1b[200~bonjour\x1b[201~'], true],
    ['un collage sur plusieurs lignes n’envoie rien', ['\x1b[200~a\rb\r\x1b[201~'], true],
    ['un collage puis Entrée', ['\x1b[200~a\rb\x1b[201~', '\r'], false],
    ['un collage coupé en deux', ['\x1b[200~abc', 'def\x1b[201~'], true],
    ['un collage vide', ['\x1b[200~\x1b[201~'], false],
    ['flèche haut : rappelle une ancienne phrase', ['\x1b[A'], true],
    ['flèche haut, mode application', ['\x1bOA'], true],
    ['flèches gauche et droite', ['\x1b[C\x1b[D'], false],
    ['Échap seule', ['\x1b'], false],
    ['Échap ne vide pas la zone', ['a', '\x1b'], true],
    ['Maj+Tab, Suppr, Début', ['\x1b[Z', '\x1b[3~', '\x1b[H'], false],
    ['effacement arrière', ['\x7f'], false],
    ['le terminal gagne et perd le focus', ['\x1b[I\x1b[O'], false],
    ['souris', ['\x1b[<0;12;5M\x1b[<0;12;5m'], false],
    ['souris ancienne', ['\x1b[M abc'.slice(0, 6)], false],
    ['réponses automatiques', ['\x1b[?1;2c', '\x1b[12;40R', '\x1b[0n', '\x1b[?2026;2$y', '\x1b]11;rgb:ffff/ffff/ffff\x1b\\', '\x1bP>|xterm\x1b\\'], false],
    ['réponse automatique au milieu d’une phrase', ['ab', '\x1b[12;40R'], true],
  ])('%s', (_nom, touches, attendu) => {
    expect(suite(...touches)).toBe(attendu)
  })
})
