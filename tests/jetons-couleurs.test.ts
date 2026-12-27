import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'

const ECRAN = path.join(import.meta.dirname, '..', 'src', 'ecran')
test('aucune couleur hors de jetons.css', () => {
  for (const f of readdirSync(ECRAN, { recursive: true, encoding: 'utf8' })) {
    if (!/\.(css|tsx?)$/.test(f) || f.endsWith('jetons.css')) continue
    // « #000 » dans un masque n'est pas une couleur : c'est ce qui se voit.
    const texte = readFileSync(path.join(ECRAN, f), 'utf8').replace(/mask: [^;]+;/g, '')
    expect(texte.match(/#[0-9a-f]{3,8}\b(?!')|rgba?\(/gi), f).toBeNull()
  }
})

/** Contraste entre deux couleurs, règle WCAG. 4,5 : lisible à taille normale. */
const canaux = (h: string): number[] => (h.length === 4 ? [...h.slice(1)].map((c) => c + c) : h.slice(1).match(/../g)!).map((c) => parseInt(c, 16))
const clarte = (c: number[]): number => c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0)
const contraste = (a: number[], b: number[]): number => { const [x, y] = [clarte(a), clarte(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05) }
test.each(['clair', 'sombre'])('chaque état se lit : contraste d’au moins 4,5 en %s', (palette) => {
  const jetons = new Map<string, string>()
  for (const [, qui, bloc] of readFileSync(path.join(ECRAN, 'styles', 'jetons.css'), 'utf8').matchAll(/(\.app(?:\.sombre)?) \{([^}]*)\}/g)) {
    if (qui === '.app' || palette === 'sombre') for (const [, nom, v] of bloc!.matchAll(/--([\w-]+): (#[0-9a-f]+)/g)) jetons.set(nom!, v!)
  }
  const c = (nom: string): number[] => canaux(jetons.get(nom)!)
  const paires = ['fini', 'travail', 'controle', 'corrige', 'attend', 'quota', 'toi', 'echoue'].map((t) => [`encre-${t}`, `fond-${t}`])
  paires.push(['wait', 'card'], ['fail', 'card'], ['done', 'card'], ['work', 'card'], ['queue', 'card'], ['mut', 'card'], ['mut', 'bg'], ['ink', 'bg'])
  for (const [a, b] of paires) expect(contraste(c(a!), c(b!)), `${a} sur ${b}`).toBeGreaterThanOrEqual(4.5)
  // Focus : la tuile qui attend l'utilisateur, wait à 20 % sur la carte.
  const tuile = c('card').map((v, i) => v * 0.8 + c('wait')[i]! * 0.2)
  expect(contraste(c('ink'), tuile)).toBeGreaterThanOrEqual(4.5)
  expect(contraste(c('wait'), tuile), 'point orange').toBeGreaterThanOrEqual(3)
})
