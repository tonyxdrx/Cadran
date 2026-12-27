import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { etatEtape, fenetresPar, type Etape, type EtatProjet } from '../partage/etat.ts'
import type { Situation } from '../partage/contrat.ts'
import { Gestes } from './Changements.tsx'
import { Horloge, nomIa } from './commun.tsx'
import type { Projet } from './magasin.ts'
import { auTravail, dureeCase, enJetons, etapesVisibles, heure, motifsRefus, motJetons, nomPhase, phaseChoisie, teinteEtape, type mesures, type Teinte } from './vue.ts'
import { relations, type GenreLien } from './liens.ts'
import { Liens, Refus, useSurvol } from './Liens.tsx'
import { placerPlein, LARGEUR_PLEIN } from './placement-plein.ts'

type Chiffres = ReturnType<typeof mesures>
const groupes: [Teinte[], string][] = [
  [['toi'], 'à toi'], [['echoue'], 'en échec'], [['interrompu'], 'interrompue'], [['fige'], 'figée'],
  [['corrige'], 'en correction'], [['controle'], 'en contrôle'], [['attend','bloquee','quota','prete'], 'en attente'],
]
/** Ce qui ne se débloquera pas sans l'utilisateur. */
const urgents = ['à toi','en échec','figée']
const cles: [GenreLien,string][] = [['fait','Étape d’avant finie'],['cours','En cours'],['attente','Attend l’autre étape'],['retour','Refusée, nombre de fois'],['lie','Mêmes fichiers']]

function contenu(etat: EtatProjet, e: Etape, situation: Situation, chiffres: Chiffres) {
  const { cause } = etatEtape(etat,e.id)!
  const m = chiffres.etapes.get(e.id)!
  const fs = [...fenetresPar(etat,e.id)].sort((a,b) => b.seq-a.seq)
  const f = fs.find(auTravail) ?? fs.find(x => x.ouverte) ?? fs.find(x => x.role === 'realisation')
  let qui = f?.nom ?? '—', ia = f ? nomIa(situation,f.ia) : ''
  let temps = dureeCase(m.ms), jetons = enJetons(m.jetons+m.relus)
  if (e.genre === 'decision' || cause?.type === 'prete' || cause?.type === 'attend_etapes' || cause?.type === 'bloquee_par') {
    ia = temps = jetons = ''
    if (e.genre === 'decision') qui = 'Toi'
    else if (cause?.type === 'attend_etapes' || cause?.type === 'bloquee_par') {
      const codes = cause.etapes.map(id => etat.etapes.get(id)?.code ?? id)
      const liste = codes.length > 3 ? `${codes.slice(0,2).join(', ')} et ${codes.length-2} autres` : new Intl.ListFormat('fr').format(codes)
      qui = `${cause.type === 'bloquee_par' ? 'Bloquée par' : 'Attend'} ${liste}`
    } else qui = 'Le chef va la lancer'
  } else if (cause?.type === 'quota') temps = cause.jusqua === null ? 'heure inconnue' : `jusqu’à ${heure(cause.jusqua)}`
  return { ...teinteEtape(etat,e.id), qui, ia, temps, jetons, refus: m.refus }
}

export function PleinEcran({ racine, projet, etat, situation, choisie, chiffres, direct, sortir }: {
  racine: RefObject<HTMLElement | null>; projet: Projet; etat: EtatProjet; situation: Situation; choisie: string | null
  chiffres: Chiffres; direct: boolean; sortir: (id?: string) => void
}) {
  const [choix, choisir] = useState<string>()
  const phase = choix && etat.phases.has(choix) ? choix : phaseChoisie(etat, choisie)
  const [legende, montrer] = useState(() => { try { return localStorage.getItem('legende-plein') !== 'cache' } catch { return true } })
  function basculer() {
    montrer(!legende)
    try { localStorage.setItem('legende-plein',legende ? 'cache' : 'ouverte') } catch { /* La légende reste utilisable. */ }
  }
  const vue = useRef<HTMLDivElement>(null)
  const quitter = useRef<HTMLButtonElement>(null)
  const [taille, mesurer] = useState({ l: 1, h: 1 })
  useLayoutEffect(() => {
    const entete = racine.current?.parentElement?.querySelector<HTMLElement>('.entete')
    if (entete) entete.inert = true
    quitter.current?.focus()
    const v = vue.current!
    const lire = () => mesurer({ l: v.clientWidth, h: v.clientHeight })
    lire()
    const obs = new ResizeObserver(lire)
    obs.observe(v)
    return () => { obs.disconnect(); if (entete) entete.inert = false }
  }, [])
  useEffect(() => {
    function changement() { if (!document.fullscreenElement) sortir() }
    function touche(e: KeyboardEvent) { if (e.key === 'Escape') { e.preventDefault(); sortir() } }
    document.addEventListener('fullscreenchange',changement)
    window.addEventListener('keydown',touche)
    return () => { document.removeEventListener('fullscreenchange',changement); window.removeEventListener('keydown',touche) }
  }, [sortir])
  const etapes = useMemo(() => etapesVisibles(etat).filter(e => e.phaseId === phase), [etat,phase])
  const liens = useMemo(() => relations(etat,etapes,chiffres.etapes), [etat,etapes,chiffres])
  const plan = useMemo(() => placerPlein(etapes,liens,taille.l,taille.h), [etapes,liens,taille])
  const survol = useSurvol(plan.liens)
  const motifs = useMemo(() => motifsRefus(projet.faits, etat.seq), [projet.faits, etat.seq])
  const [fiche, montrerFiche] = useState<{ id: string; style: CSSProperties }>()
  const minuteur = useRef(0)
  useEffect(() => () => clearTimeout(minuteur.current), [])
  function approcher(id: string, el: HTMLElement) {
    clearTimeout(minuteur.current)
    if (fiche?.id === id) return
    const r = el.getBoundingClientRect()
    // Dessous s'il y a la place, sinon au-dessus.
    const style = { left: Math.max(8, Math.min(r.left, innerWidth-268)), ...(r.bottom+230 < innerHeight ? { top: r.bottom+6 } : { bottom: innerHeight-r.top+6 }) }
    minuteur.current = window.setTimeout(() => montrerFiche({ id, style }), 250)
  }
  function quitterFiche(e?: { currentTarget: HTMLElement; relatedTarget: EventTarget | null }) {
    // Les changements s'ouvrent depuis la fiche : elle doit rester derrière eux.
    if (document.querySelector('.changements')) return
    if (e && e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return
    clearTimeout(minuteur.current)
    minuteur.current = window.setTimeout(() => montrerFiche(undefined), 200)
  }
  const lecture = new Map(etapes.map(e => [e.id,contenu(etat,e,situation,chiffres)]))
  const compte = groupes.flatMap(([ts,mot]) => {
    const n = [...lecture.values()].filter(x => ts.includes(x.teinte)).length
    return n ? [{ urgent: urgents.includes(mot), texte: `${n} ${mot}${n>1 && (mot==='figée'||mot==='interrompue')?'s':''}` }] : []
  })
  const resume = compte.map(c => c.texte).join(', ')
  // Fenêtre étroite : ce qui demande l'utilisateur d'abord. Le reste se lit au survol.
  const presse = compte.filter(c => c.urgent).map(c => c.texte).join(', ')
  const court = taille.l < 1400 && presse ? presse : resume
  const agents = etapes.flatMap(e => fenetresPar(etat,e.id)).filter(f => f.role !== 'chef' && auTravail(f))
  const cible = plan.cases.get(agents[0]?.etapeId ?? '')
  const centreX = cible ? (cible.x + 102)*plan.zoom : 0
  const centreY = cible ? (cible.y + cible.h/2)*plan.zoom : 0
  useLayoutEffect(() => {
    const v = vue.current!
    v.scrollLeft = centreX-v.clientWidth/2
    v.scrollTop = centreY-v.clientHeight/2
  }, [phase,centreX,centreY,taille])
  const [caches, noter] = useState({ avant: 0, apres: 0, toi: 0 })
  /** Ce qui dépasse de chaque côté, au moins à moitié caché : toujours écrit, jamais coupé en silence. */
  function regarder() {
    const v = vue.current!
    const g = v.scrollLeft, d = g+v.clientWidth
    let avant = 0, apres = 0, toi = 0
    for (const [id,c] of plan.cases) {
      const cote = c.x*plan.zoom < g-4 ? -1 : (c.x+LARGEUR_PLEIN)*plan.zoom > d+4 ? 1 : 0
      if (cote < 0) avant++
      if (cote > 0) apres++
      if (cote && teinteEtape(etat,id).teinte === 'toi') toi = cote
    }
    noter(c => c.avant === avant && c.apres === apres && c.toi === toi ? c : { avant, apres, toi })
  }
  useLayoutEffect(regarder)
  function avancer(sens: number) {
    const v = vue.current!
    v.scrollTo({ left: v.scrollLeft+sens*v.clientWidth*.7, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  const chef = [...etat.fenetres.values()].filter(f => f.role === 'chef').sort((a,b)=>b.seq-a.seq)[0]
  const chefEtat = !chef?.ouverte ? 'est arrêté' : [...etat.demandes.values()].some(d => d.fenetreId === chef.id) ? 't’attend' : chef.muette ? 'ne répond plus' : auTravail(chef) ? 'travaille' : chef.derniereFin === 'quota' ? 'attend le quota' : 'se repose'
  const m = chiffres.phases.get(phase ?? '')
  const totaux = [[dureeCase(m?.ms ?? 0),'de travail'], [`${etapes.filter(e=>e.terminee).length} sur ${etapes.length}`,etapes.filter(e=>e.terminee).length>1?'étapes finies':'étape finie'],[agents.length,agents.length>1?'agents au travail':'agent au travail'],[enJetons((m?.jetons ?? 0)+(m?.relus ?? 0)), taille.l < 1400 ? 'jetons' : motJetons(m?.relus ?? 0)]]
  return <main className="plein-ecran" ref={racine} aria-label="Canvas en plein écran">
    <header className="bande-pleine">
      <div className="phase-pleine">{etat.phases.size>1 ? <select aria-label="Phase" value={phase} onChange={e=>choisir(e.target.value)}>{[...etat.phases.keys()].map(id=><option key={id} value={id}>{nomPhase(etat,id)}</option>)}</select> : <b>{phase && nomPhase(etat,phase)}</b>}{!direct && <small>lecture seule</small>}<span>{etat.projet?.nom}</span></div>
      {phase && <>{totaux.map(([val,mot]) => <div className="total-plein" key={mot} title={String(mot).startsWith('jetons') ? motJetons(m?.relus ?? 0) : undefined}><b>{val}</b><span>{mot}</span></div>)}
      <div className="progres-plein"><div aria-label="Une barre par étape">{etapes.map(e=><i key={e.id} data-teinte={lecture.get(e.id)!.teinte} title={`${e.code} ${e.titre} · ${lecture.get(e.id)!.mot}`}/>)}</div><span title={resume}>{court}</span></div>
      <div className="chef-plein"><b>@chef {chefEtat}</b><span>{nomIa(situation,chef?.ia ?? etat.projet!.chef)}, {enJetons((m?.chef ?? 0)+(m?.chefRelus ?? 0))} jetons</span></div></>}
      <button ref={quitter} className="b plein" onClick={()=>sortir()}>Quitter le plein écran</button>
    </header>
    <div className={`vue-pleine ${caches.avant ? 'suite-g' : ''} ${caches.apres ? 'suite-d' : ''}`} ref={vue} onScroll={()=>{ regarder(); if (fiche) quitterFiche() }} onWheel={e=>{
      const v=e.currentTarget
      if (!e.deltaX && v.scrollWidth>v.clientWidth && !e.shiftKey && v.scrollHeight<=v.clientHeight+1) v.scrollLeft+=e.deltaY*(e.deltaMode===1?24:1)
    }}>
    {!phase ? <p>Le chef n’a pas encore découpé le travail.</p> : <div className="format-plein" style={{ width: Math.floor(plan.l*plan.zoom), height: Math.floor(plan.h*plan.zoom) }}>
      <div className="plan-plein" style={{ width: plan.l, height: plan.h, transform: `scale(${plan.zoom})` }}>
        <Liens liens={plan.liens} l={plan.l} h={plan.h} actif={survol.actif}/>
        {etapes.map(e=>{
          const c=plan.cases.get(e.id)!, v=lecture.get(e.id)!
          return <button key={e.id} className={`pleine-case ${c.h>46 ? '' : 'basse'}`} data-code={e.code} data-teinte={v.teinte} data-quota={v.mot === 'Attend le quota' || undefined} {...survol.caseProps(e.id)} onMouseEnter={x=>approcher(e.id,x.currentTarget)} onMouseOut={quitterFiche} style={{ left:c.x, top:c.y, height:c.h }} onClick={()=>sortir(e.id)} aria-label={`${e.code} ${e.titre}, ${v.mot}, ${v.qui} ${v.ia} ${v.temps} ${v.jetons}${v.jetons?' jetons':''}, ${v.refus} refus`}>
            <span><strong>{v.mot === 'Attend le quota' && <Horloge/>}{v.mot}</strong><span>{e.code}</span></span><b className="coupe" title={e.titre}>{e.titre}</b>
            {c.h>46 && <><span><span className="coupe" title={v.qui}>{v.qui}</span><span>{v.ia}</span></span>{v.temps && <span><span>{v.temps}</span><span>{v.jetons}</span></span>}</>}
          </button>
        })}
        <Refus liens={plan.liens} cases={plan.cases} largeur={LARGEUR_PLEIN} actif={survol.actif}/>
      </div>
    </div>}
    </div>
    {(() => {
      const e = fiche && etapes.find(x => x.id === fiche.id)
      const commence = !!e && fenetresPar(etat,e.id).length > 0
      if (!e || (!commence && !motifs.has(e.id)) || e.genre === 'decision') return null
      return <aside className="fiche-pleine" style={fiche!.style} aria-label={`Actions sur ${e.titre}`} onMouseEnter={()=>clearTimeout(minuteur.current)} onMouseLeave={()=>quitterFiche()}>
        {motifs.has(e.id) && <p><b>Dernier refus : </b>{motifs.get(e.id)}</p>}
        {direct && <Gestes key={e.id} projetId={projet.id} etape={e} commence={commence}/>}
      </aside>
    })()}
    <footer>
      {caches.avant+caches.apres > 0 && <nav className="suite-pleine" aria-label="Étapes hors de la vue">
        {caches.avant > 0 && <button className={`b carte-b ${caches.toi < 0 ? 'c-wait' : ''}`} onClick={()=>avancer(-1)}>← {caches.avant} {caches.avant>1?'étapes':'étape'} avant</button>}
        {caches.apres > 0 && <button className={`b carte-b apres ${caches.toi > 0 ? 'c-wait' : ''}`} onClick={()=>avancer(1)}>{caches.apres} {caches.apres>1?'étapes':'étape'} après →</button>}
      </nav>}
      {legende ? <div className="legende-pleine">{cles.map(([genre,mot])=><span key={genre}><Liens l={46} h={16} liens={[{ de:'', vers:'',genre,d:'M5 8H40' }]}/>{mot}</span>)}<button onClick={basculer}>Cacher la légende</button></div> : <button className="b carte-b" onClick={basculer}>Légende</button>}
    </footer>
  </main>
}
