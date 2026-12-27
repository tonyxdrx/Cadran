/**
 * « Depuis ta dernière visite » : une visite dure tant que l'utilisateur bouge la souris ou tape dans un projet ouvert.
 * Laisser TDeck allumé la nuit compte donc comme une absence.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { demander, useDonnees, type Projet } from './magasin.ts'
import { ABSENCE_MS, type Absence } from './vue.ts'

const RYTHME_MS = 3000
const vus = new Map<string, Absence>()
const absences = new Map<string, Absence>()
const abonnes = new Set<() => void>()
const prevenir = (): void => { for (const f of abonnes) f() }

function noter(p: Projet, connus: readonly (readonly [string, number, number])[]): void {
  const a = Date.now()
  const connu = connus.find(([id]) => id === p.id)
  const dernier = vus.get(p.id) ?? (connu === undefined ? undefined : { seq: connu[1], a: connu[2] })
  if (dernier !== undefined && a - dernier.a < RYTHME_MS) return
  // Parti deux fois sans avoir lu : le premier départ compte.
  if (dernier !== undefined && a - dernier.a > ABSENCE_MS && dernier.seq < p.etat.seq && !absences.has(p.id)) {
    absences.set(p.id, dernier)
    prevenir()
  }
  vus.set(p.id, { seq: p.etat.seq, a })
  void demander('noterVisite', { projetId: p.id, seq: p.etat.seq }).catch(() => {})
}

/** À poser une fois : `projet` est celui que l'utilisateur regarde, s'il y en a un. */
export function useVisite(projet: Projet | undefined): void {
  const connus = useDonnees().situation?.vus
  useEffect(() => {
    if (projet === undefined || connus === undefined) return
    const la = (): void => noter(projet, connus)
    const gestes = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const
    for (const g of gestes) window.addEventListener(g, la, { passive: true })
    return () => { for (const g of gestes) window.removeEventListener(g, la) }
  }, [projet, connus])
}

export const useAbsence = (projetId: string): Absence | undefined => useSyncExternalStore((f) => (abonnes.add(f), () => void abonnes.delete(f)), () => absences.get(projetId))
export function lu(projetId: string): void {
  absences.delete(projetId)
  prevenir()
}
