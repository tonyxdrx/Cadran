import { useState, type ReactNode } from 'react'
import { Icone, Point, repondre, useHeure, useNav } from './commun.tsx'
import { demander, dire as avertir, type Projet } from './magasin.ts'
import { depuis, dire, etapesVisibles, fenetresUtiles, nomPhase, phasePassee, signeEtape, titreDemande, vagues, type Signe } from './vue.ts'

const derniereDate = (p: Projet): number => p.faits.at(-1)?.a ?? 0
/** Ceux qui attendent l'utilisateur d'abord, puis les plus récents. */
const trier = (projets: readonly Projet[]): Projet[] => [...projets].sort((a, b) => Number(b.etat.demandes.size > 0) - Number(a.etat.demandes.size > 0) || derniereDate(b) - derniereDate(a))

export function Projets({ projets, nouveau }: { projets: readonly Projet[]; nouveau: () => void }): ReactNode {
  const [vedette, ...autres] = trier(projets)
  return (
    <main className="page">
      <div className="colonne">
        <div className="tete">
          <h1 className="titre">Projets en cours</h1>
          <button className="b plein" onClick={nouveau}>Nouveau projet</button>
        </div>
        {vedette && <Vedette p={vedette} />}
        {autres.length > 0 && <section aria-label="Autres projets" className="carte liste-projets">{autres.map((p) => <Rangee key={p.id} p={p} />)}</section>}
      </div>
    </main>
  )
}

function resumer(p: Projet): { signe: Signe; texte: string } {
  const { etat } = p
  const demande = [...etat.demandes.values()][0]
  if (demande !== undefined) return { signe: 'wait', texte: titreDemande(etat, demande) }
  const fenetres = fenetresUtiles(etat)
  const actifs = fenetres.filter((x) => x.signe === 'work')
  if (actifs.length > 0) return { signe: 'work', texte: actifs.length === 1 ? `${actifs[0]!.f.nom} travaille` : `${actifs.length} agents travaillent` }
  const souci = fenetres.find((x) => x.signe === 'fail' || x.signe === 'cut' || x.signe === 'lost')
  if (souci !== undefined) return { signe: souci.signe, texte: `${souci.f.nom} ${souci.signe === 'fail' ? 's’est arrêté sur une erreur' : souci.signe === 'cut' ? 'est interrompu' : 'ne répond plus'}` }
  const etapes = etapesVisibles(etat)
  if (etapes.length === 0) return { signe: 'queue', texte: 'Attend ta consigne' }
  return etapes.every((e) => e.terminee) ? { signe: 'done', texte: 'Prêt, à toi de relire' } : { signe: 'hold', texte: 'Au repos' }
}

function Vedette({ p }: { p: Projet }): ReactNode {
  const nav = useNav()
  const { etat } = p
  const demande = [...etat.demandes.values()][0]
  const r = resumer(p)
  const geste = p.faits.findLast((e) => e.fenetreId !== undefined && dire(e) !== null)
  const suite = geste === undefined ? null : dire(geste)
  return (
    <section className="carte vedette">
      <div>
        <div className="nom"><h2>{etat.projet!.nom}</h2><Retirer p={p} /></div>
        <p className={`etat c-${r.signe}`}><span className={`st ${r.signe}`} />{r.texte}</p>
        {demande === undefined
          ? <p className="dit">{suite === null ? etat.projet!.dossier : `${suite.qui} ${suite.quoi}`}</p>
          : <>
              <p className="dit">{demande.texte}</p>
              <div className="boutons" style={{ paddingTop: 8 }}>
                {demande.genre !== 'approbation' && <button className="b plein" onClick={() => repondre(p.id, demande, demande.choix[0]!)}>{demande.choix[0]}</button>}
                {demande.fenetreId === null
                  ? <button className="b trait discret" onClick={() => nav.aller({ vue: 'canvas', projetId: p.id, etapeId: null })}>Voir la demande</button>
                  : <button className="b trait discret" onClick={() => nav.aller({ vue: 'focus', projetId: p.id, fenetreId: demande.fenetreId })}>Voir le terminal</button>}
              </div>
            </>}
      </div>
      <Apercu p={p} />
    </section>
  )
}

/** La phase en cours, une colonne par vague ; les phases passées tiennent en un point chacune. */
function Apercu({ p }: { p: Projet }): ReactNode {
  const nav = useNav()
  const { etat } = p
  const phases = [...etat.phases.keys()]
  const passees = phases.filter((id) => phasePassee(etat, id)).slice(-2)
  const enCours = phases.find((id) => !phasePassee(etat, id))
  const etages: Signe[][] = passees.map(() => ['done'])
  if (enCours !== undefined) {
    const etapes = etapesVisibles(etat).filter((e) => e.phaseId === enCours)
    const v = vagues(etapes)
    for (const e of etapes) (etages[passees.length + v.get(e.id)!] ??= []).push(signeEtape(etat, e.id))
  }
  // Trois points avant ce qui se joue, trois après : l'aperçu reste lisible quelle que soit la longueur.
  const vifs = etages.findIndex((g) => g?.some((s) => s !== 'done'))
  const debut = Math.max(0, (vifs < 0 ? etages.length : vifs) - 3)
  const titre = enCours === undefined ? (phases.length > 0 ? nomPhase(etat, phases.at(-1)!) : 'Aucune étape pour l’instant') : nomPhase(etat, enCours)
  return (
    <button className="apercu discret" aria-label={`Ouvrir la chaîne de ${etat.projet!.nom}`} onClick={() => nav.aller({ vue: 'canvas', projetId: p.id, etapeId: null })}>
      <span className="etages">
        {Array.from(etages, (g) => g ?? []).slice(debut, debut + 6).map((g, i) => <span key={i} className="etage"><span className="points">{g.slice(0, 4).map((s, k) => <Point key={k} signe={s} taille="grand" />)}</span></span>)}
      </span>
      <span className="bas"><span className="coupe">{titre}</span><b>Ouvrir la chaîne</b></span>
    </button>
  )
}

function Rangee({ p }: { p: Projet }): ReactNode {
  const nav = useNav()
  const maintenant = useHeure(30_000)
  const r = resumer(p)
  const etapes = etapesVisibles(p.etat)
  const barres = barresDe(etapes.map((e) => signeEtape(p.etat, e.id)))
  return (
    <div className="rangee-cadre"><button className="rangee" onClick={() => nav.aller({ vue: 'canvas', projetId: p.id, etapeId: null })}>
      <span className="coupe">{p.etat.projet!.nom}</span>
      <span className={`c-${r.signe}`}><span className={`st ${r.signe}`} /><span className="coupe">{r.texte}</span></span>
      <span aria-hidden="true">{barres.map((s, i) => <span key={i} className={`c-${s === 'hold' || s === 'wait' ? 'work' : s}`} style={{ opacity: s === 'queue' ? 0.3 : 1 }} />)}</span>
      <span>{depuis(derniereDate(p), maintenant)}</span>
    </button><Retirer p={p} /></div>
  )
}

/** Rien n'est effacé : le projet quitte la liste. Si des agents travaillent, un second clic les arrête. */
function Retirer({ p }: { p: Projet }): ReactNode {
  const [sur, demanderSur] = useState(false)
  const [enCours, partir] = useState(false)
  const actifs = fenetresUtiles(p.etat).filter((x) => x.signe === 'work').length
  const retirer = async (): Promise<void> => {
    if (actifs > 0 && !sur) return demanderSur(true)
    partir(true)
    try {
      await demander('retirerProjet', { projetId: p.id })
      avertir('Projet retiré. Ajoute le même dossier pour le retrouver avec son historique.')
    } catch (e) {
      avertir((e as Error).message)
      partir(false)
    }
  }
  return <Icone dessin="retirer" nom={enCours ? 'Retrait…' : sur ? `Arrêter ${actifs > 1 ? `${actifs} agents` : 'l’agent'} et retirer` : 'Retirer'} ouverte={sur || enCours} classe={sur ? 'c-wait' : ''} disabled={enCours} clic={() => void retirer()} onMouseLeave={() => demanderSur(false)} onBlur={() => demanderSur(false)} />
}

/** Au plus dix barres : les étapes se regroupent, la moins avancée donne la couleur. */
function barresDe(signes: readonly Signe[]): Signe[] {
  if (signes.length <= 10) return signes.length === 0 ? ['queue'] : [...signes]
  const ordre: Signe[] = ['fail', 'cut', 'lost', 'wait', 'work', 'hold', 'queue', 'done']
  return Array.from({ length: 10 }, (_, i) => signes.slice(Math.floor((i * signes.length) / 10), Math.floor(((i + 1) * signes.length) / 10)).sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b))[0]!)
}

