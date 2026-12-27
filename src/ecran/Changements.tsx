/** Ce qu'une étape change dans les fichiers, et le bouton qui défait son travail. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Changements as Contenu } from '../partage/contrat.ts'
import type { Etape } from '../partage/etat.ts'
import { demander } from './magasin.ts'

export function Gestes({ projetId, etape, commence }: { projetId: string; etape: Etape; commence: boolean }): ReactNode {
  const [ouvert, ouvrir] = useState(false)
  // Écrit sur place : en plein écran, les messages du bas ne se voient pas.
  const [avis, dire] = useState('')
  const [enCours, attendre] = useState(false)
  const annuler = async (): Promise<void> => {
    attendre(true)
    dire('Annulation…')
    try {
      await demander('annulerFusion', { projetId, etapeId: etape.id })
      dire('')
    } catch (e) {
      dire((e as Error).message)
    }
    attendre(false)
  }
  if (!commence || etape.genre === 'decision') return null
  return (
    <>
      <button className="b large carte-b" onClick={() => ouvrir(true)}>Voir les changements</button>
      {etape.fusion !== null && <button className="b large carte-b" disabled={enCours} title="Retire ce travail du projet. L’étape redevient à faire." onClick={() => void annuler()}>Annuler ce travail</button>}
      {avis !== '' && <span className="petit" role="status">{avis}</span>}
      {ouvert && <Changements projetId={projetId} etape={etape} fermer={() => ouvrir(false)} />}
    </>
  )
}

function Changements({ projetId, etape, fermer }: { projetId: string; etape: Etape; fermer: () => void }): ReactNode {
  const [vu, poser] = useState<Contenu | string | null>(null)
  const sortie = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let la = true
    demander('voirChangements', { projetId, etapeId: etape.id }).then((c) => { if (la) poser(c) }, (e: unknown) => { if (la) poser((e as Error).message) })
    return () => { la = false }
  }, [projetId, etape.id])
  useEffect(() => {
    const avant = document.activeElement as HTMLElement | null
    sortie.current?.focus()
    const touche = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopImmediatePropagation()
      fermer()
    }
    window.addEventListener('keydown', touche, true)
    return () => { window.removeEventListener('keydown', touche, true); avant?.focus() }
  }, [])
  return createPortal(
    <section className="changements" role="dialog" aria-label={`Changements de ${etape.titre}`}>
      <header><div><h1>{etape.titre}</h1><span className="petit mut">{etape.terminee ? 'Ce que cette étape a changé' : 'Ce que cette étape change pour l’instant'}</span></div><button ref={sortie} className="b carte-b" onClick={fermer}>Fermer</button></header>
      {vu === null ? <p className="mut">Lecture…</p> : typeof vu === 'string' ? <p>{vu}</p> : vu.fichiers.length === 0 ? <p className="mut">Aucun fichier changé.</p> : (
        <>
          <ul>{vu.fichiers.map((f) => <li key={f.nom}><span title={f.nom}>{f.nom}</span>{f.plus === null ? <span className="mut">{vu.texte.includes(`b/${f.nom}`) ? 'pas du texte' : 'nouveau'}</span> : <span><b className="c-done">+{f.plus}</b> <b className="c-fail">−{f.moins}</b></span>}</li>)}</ul>
          <pre>{lignes(vu.texte).map(([genre, t], i) => <span key={i} className={genre}>{t}{'\n'}</span>)}</pre>
          {vu.coupe && <p className="mut">La suite est trop longue pour être montrée ici.</p>}
        </>
      )}
    </section>, document.fullscreenElement ?? document.querySelector('.app')!)
}

/** Sans les lignes techniques de Git : le nom du fichier, puis ce qui part et ce qui arrive. */
function lignes(texte: string): [genre: string, texte: string][] {
  let entete = false
  return texte.split('\n').flatMap((l): [string, string][] => {
    if (l.startsWith('diff --git ')) return (entete = true, [['fichier', l.slice(l.lastIndexOf(' b/') + 3)]])
    if (l.startsWith('@@')) return (entete = false, [['saut', '⋯']])
    if (entete || l.startsWith('\\ ')) return []
    return [[l[0] === '+' ? 'plus' : l[0] === '-' ? 'moins' : '', l]]
  })
}
