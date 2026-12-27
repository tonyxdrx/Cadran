import { StrictMode, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import { Canvas } from './Canvas.tsx'
import { Nav, type Navigation, type Vue } from './commun.tsx'
import { Focus } from './Focus.tsx'
import { demarrer, useAvis, useDonnees, type Projet } from './magasin.ts'
import { AutreIa, NouveauProjet, PremierLancement, type Dossier } from './NouveauProjet.tsx'
import { Parametres } from './Parametres.tsx'
import { Projets } from './Projets.tsx'
import { Quotas } from './Quotas.tsx'
import { useVisite } from './visite.ts'

const VUES: readonly (readonly [Vue, string])[] = [['projets', 'Projets'], ['focus', 'Focus'], ['canvas', 'Canvas'], ['quotas', 'Quotas']]

function App(): ReactNode {
  const { projets, situation, faute } = useDonnees()
  const avis = useAvis()
  const [ou, poser] = useState<Omit<Navigation, 'aller'>>({ vue: 'projets', projetId: null, fenetreId: null, etapeId: null })
  const [boite, ouvrir] = useState<{ quoi: 'projet'; depart: Dossier | null } | { quoi: 'ia' } | null>(null)
  const [cachee, cacher] = useState(document.hidden)
  const nav = useMemo<Navigation>(() => ({ ...ou, aller: (o) => poser((avant) => ({ ...avant, ...(o.projetId !== undefined && o.projetId !== avant.projetId ? { fenetreId: null, etapeId: null } : {}), ...o })) }), [ou])

  useEffect(() => {
    const voir = (): void => cacher(document.hidden)
    document.addEventListener('visibilitychange', voir)
    const oublier = window.tdeck.ecouter('montrer', (m) => poser({ vue: m.fenetreId === null ? 'canvas' : 'focus', projetId: m.projetId, fenetreId: m.fenetreId, etapeId: m.fenetreId === null ? null : m.etapeId }))
    return () => (oublier(), document.removeEventListener('visibilitychange', voir))
  }, [])

  const liste = [...projets.values()].filter((p) => p.etat.projet !== null)
  // Le projet ouvert, sinon le dernier qui a bougé.
  const projet: Projet | undefined = projets.get(ou.projetId ?? '') ?? [...liste].sort((a, b) => (b.faits.at(-1)?.a ?? 0) - (a.faits.at(-1)?.a ?? 0))[0]
  useVisite(ou.vue === 'canvas' || ou.vue === 'focus' ? projet : undefined)
  const r = situation?.reglages
  const classes = ['app', r?.apparence === 'sombre' ? 'sombre' : '', `verre-${r?.verre ?? 'normal'}`, cachee ? 'cachee' : ''].join(' ')
  const vide = liste.length === 0
  return (
    <Nav.Provider value={nav}>
      <div className={classes}>
        <div className="fond" aria-hidden="true"><div className="tache" /><div className="tache" /><div className="tache" /></div>
        <div className="barre-titre" />
        {situation === null ? (faute !== null && <main className="page"><p className="vide">{faute}</p></main>) : (
          <>
            <Entete vue={ou.vue} titre={(ou.vue === 'focus' || ou.vue === 'canvas') && projet ? projet.etat.projet!.nom : 'Cadran'} aller={(vue) => nav.aller({ vue })} quota={quotaDuHaut(situation)} />
            {ou.vue === 'quotas' ? <Quotas situation={situation} projets={projets} />
              : ou.vue === 'parametres' ? <Parametres situation={situation} connecter={() => ouvrir({ quoi: 'ia' })} />
              : vide || projet === undefined ? <PremierLancement situation={situation} ouvrir={(depart) => ouvrir({ quoi: 'projet', depart })} />
              : ou.vue === 'projets' ? <Projets projets={liste} nouveau={() => ouvrir({ quoi: 'projet', depart: null })} />
              : ou.vue === 'focus' ? <Focus key={projet.id} projet={projet} situation={situation} />
              : <Canvas key={projet.id} projet={projet} situation={situation} />}
            {boite?.quoi === 'projet' && <NouveauProjet situation={situation} depart={boite.depart} fermer={() => ouvrir(null)} />}
            {boite?.quoi === 'ia' && <AutreIa fermer={() => ouvrir(null)} />}
          </>
        )}
        {avis !== '' && <div role="status" className="verre avis">{avis}</div>}
      </div>
    </Nav.Provider>
  )
}

/** Dans le bouton du haut : l'abonnement le plus entamé sur 5 heures. */
function quotaDuHaut(s: NonNullable<ReturnType<typeof useDonnees>['situation']>): { mot: string; arrete: boolean } | null {
  const jauges = s.ias.flatMap((i) => i.jauges.filter((j) => j.fenetre === '5h' && i.active).map((j) => ({ nom: i.nom, pour: j.jusqua !== null && j.jusqua < Date.now() ? 0 : Math.round(j.utilise) })))
  const plein = jauges.sort((a, b) => b.pour - a.pour)[0]
  return plein === undefined ? null : { mot: `${plein.nom} ${plein.pour} %`, arrete: plein.pour >= 100 }
}

function Entete({ vue, titre, aller, quota }: { vue: Vue; titre: string; aller: (v: Vue) => void; quota: ReturnType<typeof quotaDuHaut> }): ReactNode {
  const rang = VUES.findIndex(([v]) => v === vue)
  return (
    <header className="entete">
      <div>
        <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true" style={{ flex: 'none' }}><circle cx="11" cy="15" r="9" fill="var(--fill)" /><circle cx="22" cy="15" r="6" fill="var(--work)" /><path d="M18 9.4c2 1.2 3 3.2 3 5.6s-1 4.4-3 5.6z" fill="var(--fill)" /></svg>
        <b className="coupe" style={{ fontSize: 16 }}>{titre}</b>
      </div>
      <nav className="verre menu" aria-label="Vues">
        <div>
          <span className="goutte gloss" aria-hidden="true" style={{ transform: `translateX(${Math.max(0, rang) * 100}%)`, opacity: rang < 0 ? 0 : 1 }} />
          {VUES.map(([v, mot]) => <button key={v} aria-current={v === vue ? 'page' : undefined} onClick={() => aller(v)}>{mot}</button>)}
        </div>
      </nav>
      <div>
        {quota !== null && <button className={`b verre ${quota.arrete ? 'c-fail' : ''}`} style={{ padding: '0 16px', fontWeight: quota.arrete ? 600 : 500 }} onClick={() => aller('quotas')}>{quota.arrete && <span className="st fail mini-st" style={{ marginRight: 8 }} />}{quota.mot}</button>}
        <button className="rond verre" aria-label="Paramètres" style={vue === 'parametres' ? { color: 'var(--work)' } : undefined} onClick={() => aller('parametres')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 8h9M19 8h1M4 16h1M11 16h9" /><circle cx="16" cy="8" r="2.6" /><circle cx="8" cy="16" r="2.6" /></svg></button>
      </div>
    </header>
  )
}

demarrer()
createRoot(document.getElementById('racine')!).render(<StrictMode><App /></StrictMode>)
