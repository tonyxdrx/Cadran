import { useId, useState, type MouseEvent } from 'react'
import type { CasePlacee, Lien } from './placement.ts'

const couleurs = { simple: 'var(--queue)', attente: 'var(--lien-attente)', fait: 'var(--done)', cours: 'var(--work)', lie: 'var(--lien-lie)', retour: 'var(--fail)' }
const ordre = ['simple','attente','fait','cours','lie','retour']
export function useSurvol(liens: readonly Lien[]) {
  const [sur, survoler] = useState<string | null>(null)
  const [focus, cibler] = useState<string | null>(null)
  const actif = sur ?? focus
  const proches = new Set([actif])
  for (const l of liens) if (l.de === actif || l.vers === actif) { proches.add(l.de); proches.add(l.vers) }
  const caseProps = (id: string) => ({
    'data-efface': actif !== null && !proches.has(id),
    // La souris doit bouger : une case qui apparaît dessous n'est pas un choix.
    onMouseMove: (e: MouseEvent) => { if (e.movementX || e.movementY) survoler(id) }, onMouseLeave: () => survoler(null),
    onFocus: () => { survoler(null); cibler(id) }, onBlur: () => cibler(null),
  })
  return { actif, caseProps }
}

export function Liens({ liens, l, h, actif = null }: { liens: readonly Lien[]; l: number; h: number; actif?: string | null }) {
  const id = useId()
  return <svg className="liens" width={l} height={h} aria-hidden="true">
    <defs>{Object.entries(couleurs).map(([genre, couleur]) => <marker key={genre} id={`${id}-${genre}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill={couleur}/></marker>)}</defs>
    {[...liens].sort((a,b) => ordre.indexOf(a.genre)-ordre.indexOf(b.genre)).map((r,i) => {
      const pointe = `url(#${id}-${r.genre})`
      return <path key={i} className={r.genre} d={r.d} fill="none" stroke={couleurs[r.genre]} strokeLinecap="round" strokeWidth={r.genre === 'cours' ? 3.5 : 2.5} strokeDasharray={r.genre === 'cours' ? '14 8' : r.genre === 'attente' ? '1 7' : undefined} markerEnd={r.genre === 'simple' ? undefined : pointe} markerStart={r.genre === 'lie' ? pointe : undefined} opacity={actif && actif !== r.de && actif !== r.vers ? .12 : 1}/>
    })}
  </svg>
}

export function Refus({ liens, cases, largeur, actif }: { liens: readonly Lien[]; cases: ReadonlyMap<string, CasePlacee>; largeur: number; actif: string | null }) {
  return liens.filter(r => r.genre === 'retour').map(r => {
    const c = cases.get(r.de)!
    return <span key={r.de} title={`${r.refus} refus`} className="refus-case" style={{ left: c.x + largeur + 6, top: c.y + 12, opacity: actif && actif !== r.de ? .12 : 1 }}>{r.refus}</span>
  })
}
