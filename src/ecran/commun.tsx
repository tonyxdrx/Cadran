import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Situation } from '../partage/contrat.ts'
import type { Demande, EtatProjet } from '../partage/etat.ts'
import { faire } from './magasin.ts'
import { MOTS, titreDemande, type Signe } from './vue.ts'

export type Vue = 'projets' | 'focus' | 'canvas' | 'quotas' | 'parametres'

/** Où est l'utilisateur, et comment aller ailleurs. */
export interface Navigation {
  readonly vue: Vue
  readonly projetId: string | null
  readonly fenetreId: string | null
  readonly etapeId: string | null
  readonly aller: (ou: Partial<Pick<Navigation, 'vue' | 'projetId' | 'fenetreId' | 'etapeId'>>) => void
}
export const Nav = createContext<Navigation>(null!)
export const useNav = (): Navigation => useContext(Nav)

export const Point = ({ signe, taille = '' }: { signe: Signe; taille?: string }): ReactNode => <span className={`c-${signe}`} style={{ display: 'flex' }}><span className={`st ${signe} ${taille}`} /></span>
export const Etat = ({ signe, children }: { signe: Signe; children?: ReactNode }): ReactNode => <span className={`etat c-${signe}`}><span className={`st ${signe}`} />{children ?? MOTS[signe]}</span>

export function Choix({ nom, options, valeur, choisir, classe = '' }: { nom: string; options: readonly (readonly [string, string])[]; valeur: string; choisir: (v: string) => void; classe?: string }): ReactNode {
  return (
    <div role="group" aria-label={nom} className={`choix ${classe}`}>
      {options.map(([v, mot]) => <button key={v} type="button" aria-pressed={v === valeur} onClick={() => choisir(v)}>{mot}</button>)}
    </div>
  )
}

/** Rien à faire pour l'utilisateur : c'est le temps qui débloquera. */
export const Horloge = (): ReactNode => <svg className="horloge" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l3.5 2.5" /></svg>

const DESSINS = {
  retirer: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
  historique: 'M4 6h16M4 12h16M4 18h10',
  exporter: 'M12 4v11M7.5 11 12 15.5 16.5 11M5 20h14',
} as const
/** Une icône seule ; son nom se déplie au survol ou au clavier. */
export function Icone({ dessin, nom, clic, classe = '', ouverte = false, ...reste }: { dessin: keyof typeof DESSINS; nom: string; clic: () => void; classe?: string; ouverte?: boolean; onMouseLeave?: () => void; onBlur?: () => void; disabled?: boolean }): ReactNode {
  return (
    <button type="button" className={`icone ${ouverte ? 'ouverte' : ''} ${classe}`} aria-label={nom} onClick={clic} {...reste}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={DESSINS[dessin]} /></svg>
      <span><span>{nom}</span></span>
    </button>
  )
}

export const nomIa = (s: Situation, id: string): string => s.ias.find((i) => i.id === id)?.nom ?? id

/** Répondre à une demande. « Voir les fichiers » ouvre le dossier et laisse la demande ouverte. */
export function repondre(projetId: string, d: Demande, choix: string): void {
  if (choix.startsWith('Voir')) faire('voirDossier', { projetId, etapeId: d.etapeId })
  else faire('repondre', { projetId, demandeId: d.id, choix })
}

export function CarteDemande({ projetId, etat, d }: { projetId: string; etat: EtatProjet; d: Demande }): ReactNode {
  const nav = useNav()
  return (
    <section className="demande">
      <b className="etat c-wait"><span className="st wait" />{titreDemande(etat, d)}</b>
      <span>{d.texte}</span>
      <div className="boutons">
        {d.choix.map((c, i) => <button key={c} className={`b trait ${i === 0 ? 'plein' : 'carte-b'}`} onClick={() => repondre(projetId, d, c)}>{c}</button>)}
        {d.genre === 'accord' && d.fenetreId !== null && <button className="b trait carte-b" onClick={() => nav.aller({ vue: 'focus', fenetreId: d.fenetreId })}>Voir le terminal</button>}
      </div>
    </section>
  )
}

/** L'heure, rafraîchie à ce rythme, seulement tant que l'écran est visible. */
export function useHeure(ms: number): number {
  const [a, poser] = useState(Date.now)
  useEffect(() => {
    const m = setInterval(() => !document.hidden && poser(Date.now()), ms)
    return () => clearInterval(m)
  }, [ms])
  return a
}
