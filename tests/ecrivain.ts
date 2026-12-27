/** Écrit sans arrêt, par lots de trois faits et un message, et annonce chaque lot validé. Fait pour être tué. */
import { writeSync } from 'node:fs'
import type { NouvelEvenement } from '../src/partage/evenements.ts'
import { Journal } from '../src/principal/journal.ts'

const [fichier, tour] = process.argv.slice(2) as [string, string]
const j = Journal.ouvrir(fichier)
for (let i = 0; ; i++) {
  const lot = [0, 1, 2].map((n): NouvelEvenement => ({ id: `${tour}-${i}-${n}`, a: i, projetId: 'coupure', type: 'erreur', acteur: 'app', source: 'constate', resume: `lot ${i}`, donnees: { texte: 'x'.repeat(200) } }))
  const ecrits = j.ajouter(lot, [{ id: `${tour}-${i}`, projetId: 'coupure', de: 'app', vers: 'x', sujet: 's', texte: 't', a: i }])
  writeSync(1, ecrits.map((e) => `${e.seq}\n`).join(''))
}
