/**
 * Sous Windows, la console pose des questions au terminal (« qui es-tu ? », « où est le curseur ? ») et
 * retient le texte de l'outil tant que personne ne répond. Dans l'app, le terminal virtuel de chaque agent
 * répond : les tests font pareil, avec le même.
 */
import headless from '@xterm/headless'

export function repondeur(ecrire: (texte: string) => void): (texte: string) => void {
  const ecran = new headless.Terminal({ cols: 100, rows: 30, allowProposedApi: true })
  ecran.onData(ecrire)
  return (texte) => ecran.write(texte)
}
