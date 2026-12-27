/** Le seul passage entre l'écran et l'app : deux fonctions, et des noms choisis dans une liste. */
import { contextBridge, ipcRenderer } from 'electron'

const ANNONCES = ['faits', 'texte', 'situation', 'montrer']

contextBridge.exposeInMainWorld('tdeck', {
  demander: (nom: string, arguments_: unknown) => ipcRenderer.invoke('demander', nom, arguments_),
  ecouter: (nom: string, suite: (valeur: unknown) => void) => {
    if (!ANNONCES.includes(nom)) throw new Error('Annonce inconnue')
    const f = (_e: unknown, valeur: unknown): void => suite(valeur)
    ipcRenderer.on(nom, f)
    return () => void ipcRenderer.off(nom, f)
  },
})
