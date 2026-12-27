import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Situation } from '../partage/contrat.ts'
import { fenetresPar, type Etape, type EtatProjet, type FenetreConnue } from '../partage/etat.ts'
import { Gestes } from './Changements.tsx'
import { CarteDemande, Etat, Icone, nomIa, Point, repondre, useNav } from './commun.tsx'
import { activite, tache } from './Focus.tsx'
import { demander, dire, faire, type Projet } from './magasin.ts'
import { lu, useAbsence } from './visite.ts'
import { aTony, depuis, depuisVisite, derniersGestes, dureeCase, enJetons, enMarkdown, fenetresUtiles, heure, jour, mesures, motJetons, quand, recitEtape, recitProjet, signeEtape, type Signe } from './vue.ts'

export interface Brouillon { readonly texte: string; readonly ia: string }

interface Props {
  readonly projet: Projet
  /** L'état montré : celui de maintenant, ou celui d'un moment passé. */
  readonly etat: EtatProjet
  readonly situation: Situation
  readonly direct: boolean
  readonly brouillon: Brouillon | null
  readonly poserBrouillon: (b: Brouillon | null) => void
  readonly deplier: (phaseId: string) => void
  readonly reduire: () => void
}

export function Suivi(p: Props): ReactNode {
  const { etapeId } = useNav()
  const etape = etapeId === null ? undefined : p.etat.etapes.get(etapeId)
  const [historique, ouvrir] = useState(false)
  const retour = historique ? 'Historique' : 'Toutes les fenêtres'
  return (
    <aside className="volet verre" aria-label="Suivi">
      <button className="poignee" aria-label="Cacher le suivi" title="Cacher" onClick={p.reduire}><Chevron d="M9 5l7 7-7 7" /></button>
      <div className="corps">
        {p.brouillon !== null ? <Consigne {...p} brouillon={p.brouillon} /> : etape !== undefined && !etape.retiree ? <Detail key={etape.id} {...p} etape={etape} retour={retour} /> : historique ? <Historique {...p} fermer={() => ouvrir(false)} /> : <Ensemble {...p} historique={() => ouvrir(true)} />}
      </div>
    </aside>
  )
}

const Chevron = ({ d }: { d: string }): ReactNode => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>

/** Le volet rangé : combien de fenêtres, et l'état le plus pressant. */
export function SuiviFerme({ etat, ouvrir }: { etat: EtatProjet; ouvrir: () => void }): ReactNode {
  const fenetres = fenetresUtiles(etat)
  const signe: Signe = etat.demandes.size > 0 ? 'wait' : (fenetres[0]?.signe ?? 'queue')
  return (
    <button className={`b verre volet-ferme ${signe === 'wait' ? 'c-wait' : ''}`} aria-label="Montrer le suivi" onClick={ouvrir}>
      <Chevron d="M15 5l-7 7 7 7" />{signe !== 'queue' && <Point signe={signe} />}{signe === 'wait' ? 'T’attend' : `${fenetres.length} ${fenetres.length > 1 ? 'fenêtres' : 'fenêtre'}`}
    </button>
  )
}

function Ensemble({ projet, etat, situation, direct, deplier, historique }: Props & { historique: () => void }): ReactNode {
  const nav = useNav()
  const gestes = useMemo(() => derniersGestes(projet.faits, etat.seq), [projet.faits, etat.seq])
  // Un accord ou un feu vert se donne dans sa case ; les autres demandes ont leur carte.
  const demandes = direct ? [...etat.demandes.values()].filter((d) => d.genre !== 'accord' && d.genre !== 'approbation' && d.genre !== 'feu_vert') : []
  const fenetres = fenetresUtiles(etat)
  return (
    <>
      {direct && <Absence projet={projet} />}
      {demandes.length > 0 && <><h1>{demandes.length} {demandes.length > 1 ? 'demandes' : 'demande'}</h1>{demandes.map((d) => <CarteDemande key={d.id} projetId={projet.id} etat={etat} d={d} />)}</>}
      <div className="titre-volet"><h1>{fenetres.length === 0 ? 'Aucune fenêtre ouverte' : `${fenetres.length} ${fenetres.length > 1 ? 'fenêtres ouvertes' : 'fenêtre ouverte'}`}</h1><Icone dessin="historique" nom="Historique" clic={historique} /></div>
      {fenetres.map(({ f, signe }) => (
        <button key={f.id} className="fen" onClick={() => {
          const etape = f.etapeId === null ? undefined : etat.etapes.get(f.etapeId)
          if (etape === undefined) return nav.aller({ vue: 'focus', fenetreId: f.id })
          deplier(etape.phaseId)
          nav.aller({ etapeId: etape.id })
        }}>
          <span><b>{f.nom}</b><span className="petit mut coupe">{nomIa(situation, f.ia)}</span><span className="pousse"><Point signe={signe} /></span></span>
          <span className="petit">{tache(etat, f)}{geste(situation, f, signe, gestes)}</span>
        </button>
      ))}
    </>
  )
}

function Absence({ projet }: { projet: Projet }): ReactNode {
  const nav = useNav()
  const absence = useAbsence(projet.id)
  const vu = useMemo(() => (absence === undefined ? null : depuisVisite(projet.etat, projet.faits, absence)), [projet, absence])
  if (absence === undefined || vu === null) return null
  const montrees = vu.finies.slice(-6)
  return (
    <section className="demande" aria-label="Depuis ta dernière visite">
      <b>Depuis ta dernière visite</b>
      <span className="petit mut">{`${quand(absence.a)}, il y a ${depuis(absence.a)}`}</span>
      <div className="recit">
        {vu.lignes.slice(0, 6).map((l) => <button key={l.id} className="discret" disabled={l.etape === null} onClick={() => nav.aller({ etapeId: l.etape!.id })}><span><Point signe={l.signe === 'wait' ? 'wait' : 'hold'} /></span><span><b>{l.qui}</b> {l.quoi}</span></button>)}
        {vu.finies.length > montrees.length && <div><span><Point signe="done" /></span><span>{vu.finies.length - montrees.length === 1 ? 'Une autre étape terminée' : `${vu.finies.length - montrees.length} autres étapes terminées`}</span></div>}
        {montrees.map((e) => <button key={e.id} className="discret" onClick={() => nav.aller({ etapeId: e.id })}><span><Point signe="done" /></span><span><b>{e.titre}</b> terminée</span></button>)}
      </div>
      <div className="boutons"><button className="b trait plein" onClick={() => lu(projet.id)}>J’ai vu</button></div>
    </section>
  )
}

const PAR_PAGE = 150

function Historique({ projet, etat, situation, fermer }: Props & { fermer: () => void }): ReactNode {
  const nav = useNav()
  const [filtre, filtrer] = useState('')
  const [montrees, montrer] = useState(PAR_PAGE)
  const lignes = useMemo(() => recitProjet(etat, projet.faits, filtre), [etat, projet.faits, filtre])
  const fenetres = [...etat.fenetres.values()]
  const exporter = async (): Promise<void> => {
    try {
      const nom = `${etat.projet!.nom} historique.md`
      if (await demander('exporter', { nom, texte: enMarkdown(etat, projet.faits, (id) => nomIa(situation, id)) })) dire('Historique exporté.')
    } catch (e) {
      dire((e as Error).message)
    }
  }
  return (
    <>
      <button className="b discret retour" onClick={fermer}>Toutes les fenêtres</button>
      <div className="titre-volet"><h1>Historique</h1><Icone dessin="exporter" nom="Exporter" clic={() => void exporter()} /></div>
      <select className="champ" aria-label="Montrer" value={filtre} onChange={(e) => (filtrer(e.target.value), montrer(PAR_PAGE))}>
        <option value="">Tout le monde</option>
        <option value="toi">Toi</option>
        <optgroup label="Par IA">{[...new Set(fenetres.map((f) => f.ia))].map((ia) => <option key={ia} value={`ia:${ia}`}>{nomIa(situation, ia)}</option>)}</optgroup>
        <optgroup label="Par agent">{[...new Set(fenetres.map((f) => f.nom))].map((n) => <option key={n} value={`agent:${n}`}>{n}</option>)}</optgroup>
      </select>
      <div className="recit long">
        {lignes.length === 0 && <span className="mut">Rien pour l’instant.</span>}
        {lignes.slice(0, montrees).map((l, i) => {
          const j = jour(l.a)
          return (
            <Fragment key={l.id}>
              {(i === 0 || jour(lignes[i - 1]!.a) !== j) && <b className="petit mut">{j}</b>}
              <button className="discret" disabled={l.etape === null || l.etape.retiree} onClick={() => nav.aller({ etapeId: l.etape!.id })}>
                <span><Point signe={l.signe} /></span>
                <span><b>{l.qui}</b> {l.quoi}{l.etape !== null && <span className="mini mut coupe">{l.etape.code} {l.etape.titre}</span>}</span>
                <span className="mini mut">{heure(l.a)}</span>
              </button>
            </Fragment>
          )
        })}
        {lignes.length > montrees && <button className="b discret" onClick={() => montrer(montrees + PAR_PAGE)}>Plus ancien</button>}
      </div>
    </>
  )
}

const geste = (s: Situation, f: FenetreConnue, signe: Signe, gestes: ReadonlyMap<string, string>): string => {
  const g = (signe === 'work' ? activite(s, f.id) : null) ?? gestes.get(f.id)
  return g === undefined ? '' : ` : ${g}`
}

function Retour({ mot }: { mot: string }): ReactNode {
  const nav = useNav()
  return <button className="b discret retour" onClick={() => nav.aller({ etapeId: null })}>{mot}</button>
}

function Detail({ projet, etat, situation, direct, etape, retour }: Props & { etape: Etape; retour: string }): ReactNode {
  const nav = useNav()
  const signe = signeEtape(etat, etape.id)
  const mienne = direct && aTony(etape)
  const recit = useMemo(() => recitEtape(etat, projet.faits, etape.id), [etat, projet.faits, etape.id])
  const cout = useMemo(() => mesures(etat, projet.faits, direct ? Date.now() : projet.faits.findLast((e) => e.seq <= etat.seq)?.a ?? 0), [etat, projet.faits, direct]).etapes.get(etape.id)
  const demande = direct ? [...etat.demandes.values()].find((d) => d.etapeId === etape.id || (d.fenetreId !== null && etat.fenetres.get(d.fenetreId)?.etapeId === etape.id)) : undefined
  const fenetres = fenetresUtiles(etat).filter(({ f }) => f.etapeId === etape.id)
  const souci = direct ? fenetres.find((x) => x.signe === 'fail' || x.signe === 'cut' || x.signe === 'lost') : undefined
  const ouverte = fenetres.find((x) => x.f.ouverte)
  const rendu = projet.faits.findLast((e) => e.type === 'etape.rendue' && e.etapeId === etape.id && e.seq <= etat.seq)
  const attendues = etape.apres.flatMap((id) => { const x = etat.etapes.get(id); return x === undefined || x.terminee ? [] : [x.genre === 'decision' ? 'ton accord' : x.titre] })
  const ajouter = async (titre: string, genre: 'tache' | 'controle'): Promise<void> => {
    try {
      nav.aller({ etapeId: await demander('ajouterEtape', { projetId: projet.id, titre, genre, phaseId: etat.phases.get(etape.phaseId)?.terminee ? undefined : etape.phaseId, apres: [etape.id] }) })
    } catch (e) {
      dire((e as Error).message)
    }
  }
  return (
    <>
      <Retour mot={retour} />
      {mienne ? <Mienne projetId={projet.id} etat={etat} etape={etape} situation={situation} /> : (
        <>
          <div><h1>{etape.titre}</h1><div style={{ paddingTop: 6 }}><Etat signe={signe} /></div></div>
          <div className="recit">
            {recit.length === 0 && <div><span><Point signe="queue" /></span><span><b>Attend</b> {attendues.length > 0 ? attendues.join(', ') : 'son tour'}</span></div>}
            {recit.map((l, i) => <div key={i}><span><Point signe={l.signe} /></span><span><b>{l.qui}</b> {l.quoi}</span><span className="mini mut">{l.a === null ? '' : quand(l.a)}</span></div>)}
          </div>
        </>
      )}
      <div className="pied">
        {(cout?.jetons ?? 0) > 0 && <span className="petit mut">{dureeCase(cout!.ms)}, {enJetons(cout!.jetons + cout!.relus)} {motJetons(cout!.relus)}</span>}
        {demande !== undefined && demande.genre !== 'feu_vert' && <><p style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{demande.texte}</p>{(demande.genre === 'accord' ? demande.choix.slice(0, 1) : demande.choix).map((c, i) => <button key={c} className={`b large ${i === 0 ? 'plein' : 'carte-b'}`} onClick={() => (c === 'Voir le terminal' ? nav.aller({ vue: 'focus', fenetreId: demande.fenetreId }) : repondre(projet.id, demande, c))}>{c}</button>)}</>}
        {demande?.genre === 'feu_vert' && <button className="b large plein" onClick={() => repondre(projet.id, demande, 'Lancer')}>Lancer</button>}
        {rendu?.type === 'etape.rendue' && rendu.donnees.commit !== null && etape.terminee && <span className="petit mut">Preuve : commit {rendu.donnees.commit.slice(0, 7)}, {rendu.donnees.nbFichiers} {rendu.donnees.nbFichiers > 1 ? 'fichiers' : 'fichier'}</span>}
        {souci !== undefined && souci.signe !== 'lost' && <button className="b large plein" onClick={() => faire('reprendreFenetre', { projetId: projet.id, fenetreId: souci.f.id })}>{souci.signe === 'fail' ? 'Relancer' : 'Reprendre'}</button>}
        {souci?.signe === 'lost' && <div className="duo"><button className="b plein" title="Même conversation, sans passer par le chef" onClick={() => faire('reveillerFenetre', { projetId: projet.id, fenetreId: souci.f.id })}>Réveiller</button><button className="b carte-b" title="Un nouvel agent reprend sa consigne et son dossier" onClick={() => faire('remplacerFenetre', { projetId: projet.id, fenetreId: souci.f.id })}>Remplacer</button></div>}
        {direct && <Gestes projetId={projet.id} etape={etape} commence={fenetresPar(etat, etape.id).length > 0} />}
        {direct && ouverte !== undefined && demande?.genre !== 'approbation' && <button className="b large carte-b" onClick={() => nav.aller({ vue: 'focus', fenetreId: ouverte.f.id })}>Ouvrir en Focus</button>}
        <span className="petit mut">{direct ? 'Ajouter derrière cette étape' : 'Tu regardes le passé. Reviens en direct pour agir.'}</span>
        {direct && <div className="duo"><button className="b carte-b" onClick={() => void ajouter('Nouvelle tâche', 'tache')}>+ Tâche</button><button className="b carte-b" onClick={() => void ajouter('Contrôle', 'controle')}>+ Contrôle</button></div>}
      </div>
    </>
  )
}

/** Une étape ajoutée par l'utilisateur : elle se renomme, change d'IA ou se retire tant qu'elle n'est pas lancée. */
function Mienne({ projetId, etat, etape, situation }: { projetId: string; etat: EtatProjet; etape: Etape; situation: Situation }): ReactNode {
  const nav = useNav()
  const [titre, poserTitre] = useState(etape.titre)
  const enregistrer = (): void => {
    const propre = titre.trim()
    if (propre !== '' && propre !== etape.titre) faire('renommerEtape', { projetId, etapeId: etape.id, titre: propre })
  }
  // Enregistré quand il s'arrête d'écrire ou quitte le champ, pas à chaque lettre : l'historique ne s'efface pas.
  useEffect(() => {
    const m = setTimeout(enregistrer, 700)
    return () => clearTimeout(m)
  }, [titre, etape.titre])
  const retirer = (): void => {
    // Les étapes ajoutées derrière partent avec elle.
    const partantes = new Set([etape.id])
    for (let encore = true; encore;) {
      encore = false
      for (const e of etat.etapes.values()) if (!e.retiree && aTony(e) && !partantes.has(e.id) && e.apres.some((x) => partantes.has(x))) encore = !!partantes.add(e.id)
    }
    nav.aller({ etapeId: null })
    for (const id of [...partantes].reverse()) faire('retirerEtape', { projetId, etapeId: id })
  }
  return (
    <>
      <label className="libelle">Nom de l’étape<input type="text" className="champ" autoFocus value={titre} onChange={(e) => poserTitre(e.target.value)} onFocus={(e) => e.target.select()} onBlur={enregistrer} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} /></label>
      <Ias situation={situation} valeur={etape.ia} choisir={(ia) => faire('confierEtape', { projetId, etapeId: etape.id, ia })} />
      <button className="b large discret c-wait" onClick={retirer}>Retirer cette étape</button>
    </>
  )
}

function Ias({ situation, valeur, choisir }: { situation: Situation; valeur: string | null; choisir: (ia: string) => void }): ReactNode {
  return <div role="group" aria-label="IA" className="ias">{situation.ias.filter((i) => i.active && i.installe).map((i) => <button key={i.id} className={`b large ${i.id === valeur ? 'plein' : 'carte-b'}`} aria-pressed={i.id === valeur} onClick={() => choisir(i.id)}>{i.nom}</button>)}</div>
}

function Consigne({ projet, etat, situation, brouillon, poserBrouillon }: Props & { brouillon: Brouillon }): ReactNode {
  const chef = [...etat.fenetres.values()].find((f) => f.role === 'chef' && f.ouverte)
  const lancer = (): void => {
    if (brouillon.texte.trim() === '') return
    faire('donnerConsigne', { projetId: projet.id, texte: brouillon.texte.trim(), ...(chef === undefined ? { ia: brouillon.ia } : {}) })
    poserBrouillon(null)
    dire('Le chef prépare le plan.')
  }
  return (
    <>
      <button className="b discret retour" onClick={() => poserBrouillon(null)}>Toutes les fenêtres</button>
      <label className="libelle">Ta consigne<textarea className="champ" rows={4} autoFocus value={brouillon.texte} placeholder="Ce que tu veux obtenir" onChange={(e) => poserBrouillon({ ...brouillon, texte: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && e.ctrlKey && lancer()} /></label>
      {chef === undefined && <><b>Chef d’équipe</b><Ias situation={situation} valeur={brouillon.ia} choisir={(ia) => poserBrouillon({ ...brouillon, ia })} /></>}
      <button className="b large discret c-wait" onClick={() => poserBrouillon(null)}>Retirer cette consigne</button>
      <div className="pied"><button className="b large plein" disabled={brouillon.texte.trim() === ''} onClick={lancer}>Lancer</button></div>
    </>
  )
}
