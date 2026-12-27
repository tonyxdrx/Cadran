import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { LONGUE_COMMANDE, type Situation } from '../partage/contrat.ts'
import type { EtatProjet, FenetreConnue } from '../partage/etat.ts'
import { Etat, Horloge, nomIa, Point, repondre, useNav } from './commun.tsx'
import { faire, type Projet } from './magasin.ts'
import { Terminal } from './Terminal.tsx'
import { attendQuota, derniersGestes, fenetresUtiles, type Signe } from './vue.ts'

/** Au-delà, les terminaux qui ont fini se rangent dans « Au repos ». */
const VISIBLES = 6

export function tache(etat: EtatProjet, f: FenetreConnue): string {
  if (f.role === 'chef') return 'coordination'
  const titre = (f.etapeId === null ? undefined : etat.etapes.get(f.etapeId)?.titre) ?? 'sans étape'
  return f.role === 'controle' ? `contrôle : ${titre}` : titre
}

export function Focus({ projet, situation }: { projet: Projet; situation: Situation }): ReactNode {
  const nav = useNav()
  const { etat } = projet
  const gestes = useMemo(() => derniersGestes(projet.faits), [projet.faits])
  const toutes = fenetresUtiles(etat)
  const ouvertes = toutes.filter((x) => x.f.ouverte)
  const choisie = toutes.find((x) => x.f.id === nav.fenetreId) ?? ouvertes[0] ?? toutes[0]
  const repos = ouvertes.length > VISIBLES ? ouvertes.filter((x) => x.signe === 'hold' && !attendQuota(x.f)) : []
  const enVue = toutes.filter((x) => !repos.includes(x))
  if (choisie === undefined) return <main className="page-focus"><section className="panneau carte"><p className="vide">Aucun terminal ouvert. Donne une consigne dans le Canvas : le chef ouvrira ses agents ici.</p></section></main>
  return (
    <main className="page-focus">
      <Panneau key={choisie.f.id} projet={projet} situation={situation} f={choisie.f} signe={choisie.signe} />
      <nav aria-label="Terminaux" className="terminaux">
        {enVue.map(({ f, signe }) => (
          <button key={f.id} className={`tuile ${signe === 'wait' ? 'attend-toi' : ''}`} aria-pressed={f.id === choisie.f.id} onClick={() => nav.aller({ fenetreId: f.id })}>
            <span><b>{f.nom}</b><span className="pousse"><Point signe={signe} /></span></span>
            <span className="petit mut coupe">{nomIa(situation, f.ia)}, {tache(etat, f)}</span>
            <span className="mono coupe">{signe === 'wait' ? 'Attend ta réponse' : attendQuota(f) ? <><Horloge />Attend le quota</> : situation.activites.some(([id, t]) => id === f.id && t === LONGUE_COMMANDE) && signe === 'work' ? <><Horloge />{LONGUE_COMMANDE}</> : majuscule(attente(situation, f) ?? activite(situation, f.id) ?? gestes.get(f.id) ?? '')}</span>
          </button>
        ))}
        {repos.length > 0 && <Repos liste={repos} choisie={choisie.f.id} etat={etat} />}
      </nav>
    </main>
  )
}

const majuscule = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

/** Ce que l'agent dit ou fait à l'instant, tiré du journal de son outil. */
export const activite = (s: Situation, fenetreId: string): string | null => s.activites.find(([id]) => id === fenetreId)?.[1] ?? null

const attente = (s: Situation, f: FenetreConnue): string | null => {
  const a = s.enAttente.find((x) => x.fenetreId === f.id)
  return a === undefined ? (s.brouillons.includes(f.id) ? 'Brouillon en cours' : null) : a.raison === 'memoire' ? 'Attend de la mémoire' : 'Va démarrer'
}

function Repos({ liste, choisie, etat }: { liste: readonly { f: FenetreConnue; signe: Signe }[]; choisie: string; etat: EtatProjet }): ReactNode {
  const nav = useNav()
  const [ouvert, ouvrir] = useState(false)
  return (
    <div className="repos verre">
      <button aria-expanded={ouvert} className="discret" style={{ fontWeight: 600 }} onClick={() => ouvrir(!ouvert)}>Au repos<span className="pousse mut">{liste.length}</span></button>
      {ouvert && liste.map(({ f, signe }) => <button key={f.id} className="discret" aria-pressed={f.id === choisie} onClick={() => nav.aller({ fenetreId: f.id })}><Point signe={signe} />{f.nom}<span className="pousse petit mut coupe">{tache(etat, f)}</span></button>)}
    </div>
  )
}

function Panneau({ projet, situation, f, signe }: { projet: Projet; situation: Situation; f: FenetreConnue; signe: Signe }): ReactNode {
  const { etat } = projet
  const demande = [...etat.demandes.values()].find((d) => d.fenetreId === f.id)
  const [message, poserMessage] = useState('')
  const envoyer = (e: FormEvent): void => {
    e.preventDefault()
    const texte = message.trim()
    if (texte === '') return
    faire('envoyer', { projetId: projet.id, fenetreId: f.id, texte })
    poserMessage('')
  }
  const lancement = situation.enAttente.find((x) => x.fenetreId === f.id)
  return (
    <section className="panneau carte">
      <header>
        <h1>{f.nom}</h1>
        <span className="mut coupe">{nomIa(situation, f.ia)}, {tache(etat, f)}</span>
        <span className="pousse"><Etat signe={signe} /></span>
      </header>
      {f.ouverte && lancement === undefined
        ? <Terminal key={f.seq} fenetreId={f.id} reglages={situation.reglages} />
        : <div className="vide">
            {lancement?.raison === 'memoire' ? 'Ton PC manque de mémoire : cet agent démarre dès qu’il y a de la place.' : lancement !== undefined ? 'Cet agent va démarrer.' : 'Ce terminal est fermé. Son dossier et sa conversation sont gardés.'}
            <div className="boutons" style={{ justifyContent: 'center', paddingTop: 16 }}>
              {lancement?.raison === 'memoire' && <button className="b trait discret" onClick={() => faire('lancerQuandMeme', {})}>Lancer quand même</button>}
              {!f.ouverte && <button className="b plein" onClick={() => faire('reprendreFenetre', { projetId: projet.id, fenetreId: f.id })}>Reprendre</button>}
            </div>
          </div>}
      {demande !== undefined && (
        <div className="demande-term">
          <b>{demande.texte}</b>
          <div className="boutons">
            {demande.genre !== 'approbation' && demande.choix.map((c, i) => <button key={c} className={`b ${i === 0 ? 'plein' : c === 'Refuser' ? '' : 'trait carte-b'}`} onClick={() => repondre(projet.id, demande, c)}>{c}</button>)}
          </div>
          {demande.genre === 'accord' && f.outil === 'codex' && <button className="b lien" onClick={() => faire('laisserAuTerminal', { projetId: projet.id, demandeId: demande.id })}>Répondre dans le terminal</button>}
        </div>
      )}
      {f.ouverte && (
        <form className="ecrire" onSubmit={envoyer}>
          <input type="text" aria-label="Message pour l'agent" value={message} onChange={(e) => poserMessage(e.target.value)} placeholder={`Écrire à ${f.nom}`} />
          <button type="submit" className="b plein">Envoyer</button>
        </form>
      )}
    </section>
  )
}
