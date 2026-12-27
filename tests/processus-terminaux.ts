/** Le processus des terminaux sans Electron, pour les tests. */
import type { Ordre } from '../src/partage/terminaux.ts'
import { servirTerminaux } from '../src/terminaux/processus.ts'

const recevoir = servirTerminaux((n) => process.send!(n))
process.on('message', (m) => recevoir(m as Ordre))
process.on('disconnect', () => process.exit())
