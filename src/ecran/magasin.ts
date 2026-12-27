/** Ce que l'écran sait : les faits de chaque projet, l'état qui en découle, et la situation de l'app. */
import { useSyncExternalStore } from 'react'
import type { NomDemande, Arguments, Pont, Reponse, Situation } from '../partage/contrat.ts'
import { ETAT_VIDE, rejouer, type EtatProjet } from '../partage/etat.ts'
import type { Evenement } from '../partage/evenements.ts'

declare global {
  interface Window { tdeck: Pont }
}

export interface Projet { readonly id: string; readonly faits: readonly Evenement[]; readonly etat: EtatProjet }
export interface Donnees { readonly projets: ReadonlyMap<string, Projet>; readonly situation: Situation | null; readonly faute: string | null }

let donnees: Donnees = { projets: new Map(), situation: null, faute: null }
const abonnes = new Set<() => void>()
/** Faits arrivés pendant qu'un projet se charge. */
const enRoute = new Map<string, Evenement[]>()

function poser(d: Partial<Donnees>): void {
  donnees = { ...donnees, ...d }
  for (const f of abonnes) f()
}

function avancer(p: Projet, faits: readonly Evenement[]): Projet {
  const neufs = faits.filter((e) => e.seq > p.etat.seq)
  return neufs.length === 0 ? p : { id: p.id, faits: [...p.faits, ...neufs], etat: rejouer(neufs, p.etat) }
}

async function charger(id: string): Promise<void> {
  if (donnees.projets.has(id) || enRoute.has(id)) return
  enRoute.set(id, [])
  try {
    const faits = await demander('lireProjet', { projetId: id })
    const p = avancer(avancer({ id, faits: [], etat: ETAT_VIDE }, faits), enRoute.get(id)!)
    poser({ projets: new Map([...donnees.projets, [id, p]]) })
  } finally {
    enRoute.delete(id)
  }
}

function recevoirFaits(faits: readonly Evenement[]): void {
  const projets = new Map(donnees.projets)
  for (const id of new Set(faits.map((f) => f.projetId))) {
    const siens = faits.filter((f) => f.projetId === id)
    const p = projets.get(id)
    if (p !== undefined) projets.set(id, avancer(p, siens))
    else if (enRoute.has(id)) enRoute.get(id)!.push(...siens)
    else void charger(id)
  }
  poser({ projets })
}

function recevoirSituation(situation: Situation): void {
  // Un projet retiré quitte l'écran. Un projet tout neuf, pas encore annoncé, y reste.
  const partis = (donnees.situation?.projets ?? []).filter((id) => !situation.projets.includes(id))
  poser({ situation, ...(partis.length === 0 ? {} : { projets: new Map([...donnees.projets].filter(([id]) => !partis.includes(id))) }) })
  for (const id of situation.projets) void charger(id)
}

export function demarrer(): void {
  window.tdeck.ecouter('faits', recevoirFaits)
  window.tdeck.ecouter('situation', recevoirSituation)
  demander('demarrage', {}).then(async (s) => {
    await Promise.all(s.projets.map(charger))
    recevoirSituation(s)
  }).catch((e: unknown) => poser({ faute: (e as Error).message }))
}

export function demander<N extends NomDemande>(nom: N, arguments_: Arguments<N>): Promise<Reponse<N>> {
  return window.tdeck.demander(nom, arguments_).catch((e: unknown) => {
    // Electron ajoute sa propre phrase devant la nôtre.
    throw new Error((e as Error).message.replace(/^Error invoking remote method '\w+': (Error: )?/, ''))
  })
}
/** Un geste sans réponse attendue. L'échec s'affiche, il ne se perd pas. */
export function faire<N extends NomDemande>(nom: N, arguments_: Arguments<N>): void {
  demander(nom, arguments_).catch((e: unknown) => dire((e as Error).message))
}

let avis: { texte: string; n: number } = { texte: '', n: 0 }
const lecteurs = new Set<() => void>()
/** Message court en bas de l'écran, 3 secondes. */
export function dire(texte: string): void {
  const n = avis.n + 1
  avis = { texte, n }
  for (const f of lecteurs) f()
  setTimeout(() => {
    if (avis.n !== n) return
    avis = { texte: '', n }
    for (const f of lecteurs) f()
  }, 3200)
}
export const useAvis = (): string => useSyncExternalStore((f) => (lecteurs.add(f), () => void lecteurs.delete(f)), () => avis.texte)
export const useDonnees = (): Donnees => useSyncExternalStore((f) => (abonnes.add(f), () => void abonnes.delete(f)), () => donnees)
