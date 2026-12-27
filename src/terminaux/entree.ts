/** Démarrage du processus des terminaux dans Electron (`utilityProcess`). */
import type { Ordre } from '../partage/terminaux.ts'
import { servirTerminaux } from './processus.ts'

const port = process.parentPort
const recevoir = servirTerminaux((n) => port.postMessage(n))
port.on('message', (e) => recevoir(e.data as Ordre))
