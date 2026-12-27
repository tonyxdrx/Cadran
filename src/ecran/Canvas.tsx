import { flushSync } from 'react-dom'
import { PleinEcran } from './PleinEcran.tsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import type { Situation } from '../partage/contrat.ts'
import { fenetresPar, type Etape, type EtatProjet } from '../partage/etat.ts'
import { useNav } from './commun.tsx'
import type { Projet } from './magasin.ts'
import { Liens, Refus, useSurvol } from './Liens.tsx'
import { relations } from './liens.ts'
import { mesures, teinteEtape } from './vue.ts'
import { LARGEUR, placer, titreLong, type PhasePlacee } from './placement.ts'
import { Suivi, SuiviFerme, type Brouillon } from './Suivi.tsx'
import { axe, etapesVisibles, etatA, heure, jour, nomPhase, periode, phasePassee, prochainePhase, rangA, signeEtape, signeFenetre, vagues, type Axe } from './vue.ts'
import { nomIa, Point } from './commun.tsx'

const DIRECT = 100
/** En dessous de ce zoom, une case ne garde que son état et son titre, écrit assez gros pour se lire. */
const LOIN = 0.7
/** Encore plus loin, il n'y a plus de place pour un titre : seul l'état reste. */
const TRES_LOIN = 0.33

/** Vue du Canvas : gardée par projet tant que l'app est ouverte. */
/** `zoom` nul : au mieux pour que tout tienne en hauteur, sans devenir petit. */
interface Regard { readonly zoom: number | null; readonly toutVoir: boolean; readonly suivre: boolean; readonly deplies: Readonly<Record<string, boolean>> }
const DEPART: Regard = { zoom: null, toutVoir: false, suivre: true, deplies: {} }
const regards = new Map<string, Regard>()

/** Volet caché ou non, retenu d'une fois sur l'autre. */
const volet = {
  lire: (): boolean => { try { return localStorage.getItem('volet') === 'cache' } catch { return false } },
  ecrire: (cache: boolean): void => { try { localStorage.setItem('volet', cache ? 'cache' : 'ouvert') } catch { /* sans mémoire, il s'ouvre */ } },
}

export function Canvas({ projet, situation }: { projet: Projet; situation: Situation }): ReactNode {
  const nav = useNav()
  const [plein, afficherPlein] = useState(false)
  const racinePleine = useRef<HTMLElement>(null)
  const boutonPlein = useRef<HTMLButtonElement>(null)
  const [t, poserT] = useState(DIRECT)
  const [film, jouer] = useState(false)
  const [brouillon, poserBrouillon] = useState<Brouillon | null>(null)
  const [regard, poserRegard] = useState(() => regards.get(projet.id) ?? DEPART)
  const zoomVu = useRef(1)
  const [cache, cacher] = useState(volet.lire)
  const montrerVolet = (oui: boolean): void => (cacher(!oui), volet.ecrire(!oui))
  const changer = (r: Partial<Regard>): void => poserRegard((avant) => ({ ...avant, ...r }))
  useEffect(() => void regards.set(projet.id, regard), [projet.id, regard])

  const a = useMemo(() => axe(projet.faits), [projet.faits])
  const direct = t >= DIRECT
  const rang = direct ? projet.faits.length : rangA(a, t)
  const etat = useMemo(() => (direct ? projet.etat : etatA(projet.faits, rang)), [direct, projet, rang])

  useEffect(() => {
    if (!film) return
    const m = setInterval(() => poserT((x) => Math.min(DIRECT, x + 1)), 200)
    return () => clearInterval(m)
  }, [film])
  useEffect(() => {
    if (direct) jouer(false)
  }, [direct])

  const [horloge, reglerHorloge] = useState(Date.now)
  useEffect(() => {
    if (!direct) return
    reglerHorloge(Date.now())
    const t = setInterval(() => reglerHorloge(Date.now()), 30000)
    return () => clearInterval(t)
  }, [direct])
  const maintenant = direct ? horloge : projet.faits[rang - 1]?.a ?? 0
  const chiffres = useMemo(() => mesures(etat, projet.faits, maintenant), [etat, projet.faits, maintenant])
  const choisir = (etapeId: string | null): void => nav.aller({ etapeId })
  // Choisir une case, c'est vouloir lire son détail : le volet revient.
  useEffect(() => void (nav.etapeId !== null && cacher(false)), [nav.etapeId])
  const remonter = (x: number): void => {
    jouer(false)
    poserT(x)
    changer({ suivre: !regard.toutVoir, deplies: {} })
    choisir(null)
  }
  const nouvelle = (): void => {
    poserT(DIRECT)
    choisir(null)
    poserBrouillon({ texte: '', ia: etat.projet!.chef })
    cacher(false)
    changer({ suivre: true, toutVoir: false })
  }
  const entrer = (): void => {
    flushSync(() => { jouer(false); afficherPlein(true) })
    void racinePleine.current?.requestFullscreen?.().catch(() => { /* Le plan tient aussi dans la fenêtre. */ })
  }
  const sortir = (id?: string): void => {
    if (document.fullscreenElement === racinePleine.current && document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    flushSync(() => {
      afficherPlein(false)
      if (id) { poserBrouillon(null); cacher(false); choisir(id) }
    })
    boutonPlein.current?.focus()
  }
  if (plein) return <PleinEcran racine={racinePleine} projet={projet} etat={etat} situation={situation} choisie={nav.etapeId} chiffres={chiffres} direct={direct} sortir={sortir}/>
  return (
    <main className="canvas">
      <div className="haut">
        <Plateau entrer={entrer} boutonPlein={boutonPlein} chiffres={chiffres} projetId={projet.id} etat={etat} situation={situation} regard={regard} changer={changer} choisie={nav.etapeId} choisir={(id) => (poserBrouillon(null), choisir(id))} brouillon={brouillon !== null} nouvelle={nouvelle} zoomVu={zoomVu} />
        {cache ? <SuiviFerme etat={etat} ouvrir={() => montrerVolet(true)} /> : <Suivi reduire={() => (choisir(null), poserBrouillon(null), montrerVolet(false))} projet={projet} etat={etat} situation={situation} direct={direct} brouillon={brouillon} poserBrouillon={poserBrouillon} deplier={(phaseId) => changer({ deplies: { ...regard.deplies, [phaseId]: true }, suivre: false })} />}
      </div>
      <Histoire etat={projet.etat} faits={projet.faits.length} a={a} t={t} film={film} regard={regard} zoomVu={zoomVu} changer={changer} remonter={remonter}
        date={direct || rang === 0 ? null : projet.faits[rang - 1]!.a}
        jouer={() => {
          if (film) return jouer(false)
          if (direct) poserT(0)
          choisir(null)
          changer({ suivre: !regard.toutVoir, deplies: {} })
          jouer(true)
        }}
        enDirect={() => (jouer(false), poserT(DIRECT), choisir(null), changer({ ...DEPART }))} />
    </main>
  )
}

function Plateau({ entrer, boutonPlein, chiffres, projetId, etat, situation, regard, changer, choisie, choisir, brouillon, nouvelle, zoomVu }: {
  entrer: () => void; boutonPlein: RefObject<HTMLButtonElement | null>; chiffres: ReturnType<typeof mesures>; projetId: string; etat: EtatProjet; situation: Situation; regard: Regard; changer: (r: Partial<Regard>) => void; choisie: string | null; choisir: (id: string) => void; brouillon: boolean; nouvelle: () => void; zoomVu: RefObject<number>
}): ReactNode {
  const vue = useRef<HTMLDivElement>(null)
  const [taille, poserTaille] = useState({ l: 1080, h: 600 })
  const [fenetre, poserFenetre] = useState({ x: 0, y: 0 })
  const tire = useRef<{ x: number; y: number; g: number; h: number } | null>(null)
  const [enMain, prendre] = useState(false)
  /** Reste-t-il quelque chose à voir de chaque côté ? */
  const [cotes, poserCotes] = useState({ g: false, d: false })
  const regarderCotes = (): void => {
    const v = vue.current!
    const [g, d] = [v.scrollLeft > 12, v.scrollLeft + v.clientWidth < v.scrollWidth - 12]
    poserCotes((c) => (c.g === g && c.d === d ? c : { g, d }))
  }
  const avant = useRef<{ zoom: number; h: number; x: number; y: number } | null>(null)
  /** Moment où chaque case est apparue : elle ne rejoue pas son entrée en revenant dans la vue. */
  const apparues = useRef(new Map<string, number>())
  const entree = (id: string): string => {
    const a = apparues.current.get(id) ?? Date.now()
    apparues.current.set(id, a)
    return Date.now() - a < 400 ? 'apparait' : ''
  }

  useLayoutEffect(() => {
    const v = vue.current!
    const o = new ResizeObserver(() => poserTaille((s) => (Math.abs(s.l - v.clientWidth) + Math.abs(s.h - v.clientHeight) > 1 ? { l: v.clientWidth, h: v.clientHeight } : s)))
    o.observe(v)
    return () => o.disconnect()
  }, [])

  const { phases, infos } = useMemo(() => preparer(etat, regard.deplies, choisie), [etat, regard.deplies, choisie])
  const traits = useMemo(() => {
    const ouvertes = new Set(phases.filter(p => !p.pliee).map(p => p.id))
    return relations(etat, etapesVisibles(etat).filter(e => ouvertes.has(e.phaseId)), chiffres.etapes)
  }, [etat, phases, chiffres])
  const avecBrouillon: PhasePlacee[] = brouillon ? [...phases, { id: 'brouillon', pliee: false, etapes: [{ id: 'brouillon', vague: 0, apres: [], signe: 'wait', fenetres: 0 }] }] : phases
  const { plan, zoom } = useMemo(() => {
    const large = placer(avecBrouillon, 0, choisie, traits)
    if (!regard.toutVoir) {
      const z = regard.zoom ?? Math.min(1, Math.max(0.8, (taille.h - 2) / large.h))
      return { plan: placer(avecBrouillon, taille.h / z, choisie, traits), zoom: z }
    }
    const z = Math.min(1, Math.max(0.2, Math.min(taille.l / large.l, (taille.h - 4) / large.h)))
    return { plan: placer(avecBrouillon, taille.h / z, choisie, traits), zoom: z }
  }, [phases, traits, brouillon, taille, regard.toutVoir, regard.zoom, choisie])

  // La vue suit ce qui travaille, jusqu'à ce que l'utilisateur la déplace.
  useLayoutEffect(() => {
    const v = vue.current!
    if (regard.suivre && !regard.toutVoir) {
      v.scrollLeft = Math.max(0, (brouillon ? plan.l : plan.vifX + 125) * zoom - v.clientWidth * 0.92)
      v.scrollTop = Math.max(0, (plan.h * zoom - v.clientHeight) / 2)
    } else if (avant.current !== null && avant.current.zoom !== zoom) {
      // Zoomer garde sous la souris ce qui s'y trouvait. Les cases sont centrées en hauteur : on compte depuis le milieu.
      const { zoom: z, h, x, y } = avant.current
      v.scrollLeft = ((v.scrollLeft + x) / z) * zoom - x
      v.scrollTop = ((v.scrollTop + y - (h * z) / 2) / z) * zoom + (plan.h * zoom) / 2 - y
    }
    avant.current = { zoom, h: plan.h, x: v.clientWidth / 2, y: v.clientHeight / 2 }
    zoomVu.current = zoom
    poserFenetre({ x: v.scrollLeft, y: v.scrollTop })
    regarderCotes()
  }, [plan, zoom, taille, regard.suivre, regard.toutVoir])

  const glisser = (x: number, y: number): void => vue.current!.scrollTo({ left: x, top: y, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  // Une étape choisie dans le volet ou l'historique : la vue va jusqu'à elle, dès que sa case existe.
  const aMontrer = useRef<string | null>(null)
  useEffect(() => void (aMontrer.current = choisie), [choisie])
  useEffect(() => {
    const c = aMontrer.current === null ? undefined : plan.cases.get(aMontrer.current)
    if (c === undefined) return
    aMontrer.current = null
    const v = vue.current!
    const [x, y, l, h] = [c.x * zoom, c.y * zoom, LARGEUR * zoom, c.h * zoom]
    const [dx, dy] = [x < v.scrollLeft + 20 || x + l > v.scrollLeft + v.clientWidth - 20, y < v.scrollTop + 10 || y + h > v.scrollTop + v.clientHeight - 10]
    if (regard.toutVoir || (!dx && !dy)) return
    if (regard.suivre) changer({ suivre: false })
    glisser(dx ? x + l / 2 - v.clientWidth / 2 : v.scrollLeft, dy ? y + h / 2 - v.clientHeight / 2 : v.scrollTop)
  }, [plan, zoom, choisie])

  const avancer = (sens: number): void => {
    const v = vue.current!
    changer({ suivre: false })
    glisser(v.scrollLeft + sens * v.clientWidth * 0.7, v.scrollTop)
  }
  // Les flèches du clavier déplacent la vue, sauf pendant que l'utilisateur écrit ou règle quelque chose.
  useEffect(() => {
    const touche = (e: KeyboardEvent): void => {
      const pas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
      if (pas === undefined || e.ctrlKey || e.altKey || (e.target as Element).closest('input, textarea, select, [role=dialog]') !== null) return
      e.preventDefault()
      changer({ suivre: false })
      vue.current!.scrollBy({ left: pas[0]! * 120, top: pas[1]! * 120 })
    }
    window.addEventListener('keydown', touche)
    return () => window.removeEventListener('keydown', touche)
  }, [])

  // La molette déplace, et zoome avec Ctrl. Un projet s'étale en largeur : sans rien à voir plus haut ou plus bas, elle va de gauche à droite.
  useEffect(() => {
    const v = vue.current!
    const molette = (e: WheelEvent): void => {
      if (e.ctrlKey) {
        e.preventDefault()
        const bords = v.getBoundingClientRect()
        if (avant.current !== null) avant.current = { ...avant.current, x: e.clientX - bords.left, y: e.clientY - bords.top }
        return changer({ toutVoir: false, suivre: false, zoom: Math.min(1.5, Math.max(0.25, zoom * (e.deltaY < 0 ? 1.1 : 0.9))) })
      }
      if (e.deltaX === 0 && !e.shiftKey && v.scrollHeight <= v.clientHeight + 2) {
        e.preventDefault()
        v.scrollLeft += e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY
      }
      if (regard.suivre) changer({ suivre: false })
    }
    v.addEventListener('wheel', molette, { passive: false })
    return () => v.removeEventListener('wheel', molette)
  }, [zoom, regard.zoom, regard.suivre])

  const survol = useSurvol(plan.liens)
  const loin = zoom < LOIN
  // Seules les cases visibles sont dessinées : des centaines d'étapes restent fluides.
  const marge = 300
  const cadre = { g: fenetre.x / zoom - marge, d: (fenetre.x + taille.l) / zoom + marge, h: fenetre.y / zoom - marge, b: (fenetre.y + taille.h) / zoom + marge }
  const visible = (x: number, y: number, l: number, h: number): boolean => x + l > cadre.g && x < cadre.d && y + h > cadre.h && y < cadre.b
  // Ce qui attend l'utilisateur hors de la vue se signale sur la flèche de son côté.
  const attend = etapesVisibles(etat).flatMap((e) => { const c = plan.cases.get(e.id); return c !== undefined && signeEtape(etat, e.id) === 'wait' ? [c.x * zoom] : [] })
  const fleche = (sens: -1 | 1): ReactNode => {
    const appel = attend.some((x) => (sens < 0 ? x + LARGEUR * zoom < fenetre.x : x > fenetre.x + taille.l))
    return <button className={`rond verre fleche ${sens < 0 ? 'gauche' : 'droite'} ${appel ? 'c-wait' : ''}`} aria-label={`${sens < 0 ? 'Voir avant' : 'Voir la suite'}${appel ? ', une étape t’attend' : ''}`} onClick={() => avancer(sens)}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={sens < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} /></svg></button>
  }
  return (
    <div className="cadre">
    <button className="rond verre ouvrir-plein" ref={boutonPlein} aria-label="Plein écran" title="Plein écran" onClick={entrer}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/></svg></button>
    {cotes.g && fleche(-1)}
    {cotes.d && fleche(1)}
    <div className={`plateau ${enMain ? 'tire' : ''} ${cotes.g ? 'suite-g' : ''} ${cotes.d ? 'suite-d' : ''}`} ref={vue}
      onScroll={(e) => {
        const { scrollLeft: x, scrollTop: y } = e.currentTarget
        regarderCotes()
        if (Math.abs(x - fenetre.x) + Math.abs(y - fenetre.y) > 60) poserFenetre({ x, y })
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as Element).closest('button') !== null) return
        const v = vue.current!
        tire.current = { x: e.clientX, y: e.clientY, g: v.scrollLeft, h: v.scrollTop }
        v.setPointerCapture(e.pointerId)
        prendre(true)
      }}
      onPointerMove={(e) => {
        const d = tire.current
        if (d === null) return
        if (regard.suivre) changer({ suivre: false })
        vue.current!.scrollLeft = d.g - (e.clientX - d.x)
        vue.current!.scrollTop = d.h - (e.clientY - d.y)
      }}
      onPointerUp={() => (tire.current = null, prendre(false))} onPointerCancel={() => (tire.current = null, prendre(false))}>
      <div style={{ width: Math.round(plan.l * zoom), height: Math.round(plan.h * zoom), margin: '0 auto' }}>
        <div className={`plan ${loin ? 'loin' : ''} ${zoom < TRES_LOIN ? 'tres-loin' : ''}`} style={{ width: plan.l, height: plan.h, transform: `scale(${zoom})`, '--z': zoom } as CSSProperties}>
          {plan.bandes.map((b) => {
            const p = infos.get(b.id)
            return (
              <div key={b.id} className="bande" style={{ left: b.x, top: b.y, width: b.l, height: b.h }}>
                <div><b>{p?.nom ?? `${prochainePhase(etat)} Nouvelle consigne`}</b>{p !== undefined && <><span className="mut" style={{ whiteSpace: 'nowrap' }}>{p.faites} sur {p.total}</span><button className="b discret" onClick={() => changer({ deplies: { ...regard.deplies, [b.id]: false }, suivre: false })}>Replier</button></>}</div>
              </div>
            )
          })}
          <Liens liens={plan.liens} l={plan.l} h={plan.h} actif={survol.actif} />
          <Refus liens={plan.liens} cases={plan.cases} largeur={LARGEUR} actif={survol.actif} />
          {plan.piles.map((q) => {
            const p = infos.get(q.id)!
            return (
              <button key={q.id} className={`pile ${entree(q.id)}`} aria-label={`Déplier ${p.nom}`} style={{ left: q.x, top: q.y }} onClick={() => changer({ deplies: { ...regard.deplies, [q.id]: true }, suivre: false })}>
                <b className="coupe">{p.nom}</b><span className="petit mut">{p.dates}</span>
                <span className="perlettes c-done" aria-hidden="true">{Array.from({ length: Math.min(p.total, 26) }, (_, i) => <span key={i} />)}</span>
                <span>{p.total} {p.total > 1 ? 'tâches terminées' : 'tâche terminée'}</span>
              </button>
            )
          })}
          {etapesVisibles(etat).map((e) => {
            const c = plan.cases.get(e.id)
            if (c === undefined || !visible(c.x, c.y, LARGEUR, c.h)) return null
            const { mot, teinte } = teinteEtape(etat, e.id)
            const signe = signeEtape(etat, e.id)
            const fenetres = infos.get(e.phaseId)!.fenetres.get(e.id) ?? []
            return (
              <button key={e.id} {...survol.caseProps(e.id)} data-teinte={teinte} title={`${e.code} · ${e.titre} · ${mot}`} aria-label={`${e.code} ${e.titre}, ${mot}`} className={`case ${entree(e.id)} ${titreLong(e.titre) ? 'long' : ''}`} aria-pressed={choisie === e.id} style={{ left: c.x, top: c.y, height: c.h }} onClick={() => (changer({ suivre: false }), choisir(e.id))}>
                <span className={`ligne-etat c-${signe}`}><span className={`st ${loin && signe === 'work' ? 'done' : signe}`} />{!loin && mot}{!loin && <span className="pousse">{e.genre === 'decision' ? 'Toi' : e.code}</span>}</span>
                <b title={e.titre}>{e.titre}</b>
                {!loin && fenetres.length === 0 && lignesDe(etat, e, 0) === 1 && <span className="qui"><Point signe={signe} taille="mini-st" /><span>{e.genre === 'decision' ? 'Toi' : 'Feu vert'}</span></span>}
                {!loin && fenetres.map((f) => (
                  <span key={f.id} className="qui-bloc">
                    <span className="qui"><Point signe={signeFenetre(etat, f)} taille="mini-st" /><span>{f.nom}</span><span className="pousse mut coupe">{nomIa(situation, f.ia)}</span></span>
                    {f.skills.length > 0 && <span className="qui-skills" title={f.skills.join(', ')}>{f.skills.map((s) => <span key={s} className="pilule-skill">{s}</span>)}</span>}
                  </span>
                ))}
              </button>
            )
          })}
          {brouillon
            ? <div className="case apparait" aria-pressed="true" style={{ left: plan.cases.get('brouillon')!.x, top: plan.cases.get('brouillon')!.y, height: 80, outline: '3px solid var(--ink)' }}><span className="ligne-etat c-wait"><span className="st wait" />T’attend</span><b>Écris ta consigne</b></div>
            : <button className="ajout-phase discret" style={{ left: plan.fin.x, top: plan.fin.y }} onClick={nouvelle} data-projet={projetId}><span aria-hidden="true">+</span>Nouvelle consigne</button>}
        </div>
      </div>
    </div>
    </div>
  )
}

/** Une décision prise ou à prendre, un feu vert attendu : une ligne aussi, celle de l'utilisateur. */
const lignesDe = (etat: EtatProjet, e: Etape, fenetres: number, avecSkills = 0): number => (fenetres > 0 ? fenetres + avecSkills : (e.genre === 'decision' && e.terminee) || signeEtape(etat, e.id) === 'wait' ? 1 : 0)

interface InfoPhase { nom: string; dates: string; total: number; faites: number; fenetres: Map<string, ReturnType<typeof fenetresDe>> }

function fenetresDe(etat: EtatProjet, etapeId: string): (typeof etat.fenetres extends ReadonlyMap<string, infer F> ? F : never)[] {
  // Les quatre dernières : une étape très reprise ne prend pas tout l'écran, le volet garde tout.
  return [...fenetresPar(etat, etapeId)].sort((a, b) => a.seq - b.seq).slice(-4)
}

function preparer(etat: EtatProjet, deplies: Regard['deplies'], choisie: string | null): { phases: PhasePlacee[]; infos: Map<string, InfoPhase> } {
  const infos = new Map<string, InfoPhase>()
  const toutes = etapesVisibles(etat)
  const phaseChoisie = choisie === null ? undefined : etat.etapes.get(choisie)?.phaseId
  const phases = [...etat.phases.keys()].map((id): PhasePlacee => {
    const etapes = toutes.filter((e) => e.phaseId === id)
    const v = vagues(etapes)
    const fenetres = new Map(etapes.map((e) => [e.id, fenetresDe(etat, e.id)]))
    const dates = [...fenetres.values()].flat().map((f) => f.dernierSigne)
    infos.set(id, { nom: nomPhase(etat, id), total: etapes.length, faites: etapes.filter((e) => e.terminee).length, fenetres, dates: dates.length === 0 ? '' : periode(Math.min(...dates), Math.max(...dates)) })
    return { id, pliee: !(deplies[id] ?? (phaseChoisie === id || !phasePassee(etat, id))), etapes: etapes.map((e) => { const fs = fenetres.get(e.id)!; return { id: e.id, vague: v.get(e.id)!, apres: e.apres, signe: signeEtape(etat, e.id), fenetres: lignesDe(etat, e, fs.length, fs.filter((f) => f.skills.length > 0).length), long: titreLong(e.titre) } }) }
  })
  return { phases, infos }
}
function Histoire({ etat, faits, a, t, film, regard, zoomVu, changer, remonter, date, jouer, enDirect }: {
  etat: EtatProjet; faits: number; a: Axe; t: number; film: boolean; regard: Regard; zoomVu: RefObject<number>; changer: (r: Partial<Regard>) => void; remonter: (t: number) => void; date: number | null; jouer: () => void; enDirect: () => void
}): ReactNode {
  const direct = t >= DIRECT
  const retour = regard.toutVoir || !regard.suivre || !direct
  const haut = Math.max(1, ...a.barres)
  const zoomer = (d: number): void => changer({ toutVoir: false, suivre: false, zoom: Math.min(1.5, Math.max(0.25, zoomVu.current + d)) })
  return (
    <section className="histoire verre" aria-label="Historique">
      <div className="gestes">
        <span>{direct ? 'En direct' : date === null ? 'Au début, lecture seule' : `${jour(date)} à ${heure(date)}, lecture seule`}</span>
        <div>
          <button className="b plein" style={{ width: 96, padding: 0 }} disabled={faits < 2} onClick={jouer}>{film ? 'Pause' : 'Rejouer'}</button>
          <button className="b carte-b" style={{ padding: '0 16px' }} onClick={() => (retour ? enDirect() : changer({ toutVoir: true }))}>{retour ? `En direct${!direct && etat.demandes.size > 0 ? ` (${etat.demandes.size})` : ''}` : 'Tout voir'}</button>
          <button className="rond carte-b" aria-label="Dézoomer" onClick={() => zoomer(-0.15)}>−</button>
          <button className="rond carte-b" aria-label="Zoomer" onClick={() => zoomer(0.15)}>+</button>
        </div>
      </div>
      <div className="temps">
        <div className="reperes">{a.reperes.filter((r) => etat.phases.has(r.phaseId)).map((r) => <button key={r.phaseId} className="coupe" style={{ left: `${r.debut}%`, width: `${Math.max(0, r.fin - r.debut)}%` }} onClick={() => remonter(r.fin >= 100 ? DIRECT : Math.max(0, r.fin - 1))}>{nomPhase(etat, r.phaseId)}</button>)}</div>
        <div role="img" aria-label="Nombre de fenêtres ouvertes au fil du temps" className="barres">{a.barres.map((n, i) => <span key={i} style={{ height: 3 + n * Math.min(5, 43 / haut), opacity: i * 2 <= t ? 1 : 0.22 }} />)}</div>
        <input type="range" min={0} max={DIRECT} step={1} value={t} aria-label="Remonter le temps" onChange={(e) => remonter(Number(e.target.value))} />
        <span className="mini mut">Fenêtres ouvertes au fil du temps</span>
      </div>
    </section>
  )
}
