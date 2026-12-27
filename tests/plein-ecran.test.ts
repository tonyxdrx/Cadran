import { expect, test } from 'vitest'
import { Recit } from './aide.ts'
import { rejouer } from '../src/partage/etat.ts'
import { mesures, teinteEtape, dureeCase, phaseChoisie } from '../src/ecran/vue.ts'
import { relations } from '../src/ecran/liens.ts'

const base = () => new Recit().phase('p', 'Phase').etape('p', 'e', 'Étape')
const faitsDe = (r: Recit) => r.faits.map((f, i) => ({ ...f, seq: i + 1 }))
const actif = () => base().ouvrir('e', '@a')
const rendu = () => actif().rendre('e', '@a').finTour('@a')
const verdict = (oui: boolean) => rendu().ouvrir('e', '@c', 'codex', 'controle').controler('e', '@c', oui).finTour('@c')
const demande = (r: Recit) => r.dire('demande.ouverte', 'app', { demandeId: 'd', genre: 'trois_retours', choix: ['Reprendre'], texte: 'Reprendre ?' }, { etapeId: 'e' })
test.each([
  [demande(actif()), 'toi', 'T’attend'],
  [actif().rendre('e', '@a', null), 'fini', 'Terminé'],
  [actif().finTour('@a', 'erreur'), 'echoue', 'Échoué'],
  [actif().fermer('@a'), 'interrompu', 'Interrompu'],
  [actif().dire('fenetre.muette', 'app', {}, { fenetreId: '@a' }), 'fige', 'Ne répond plus'],
  [rendu().ouvrir('e', '@c', 'codex', 'controle'), 'controle', 'En contrôle'],
  [verdict(false).tour('@a'), 'corrige', 'Corrige'],
  [actif(), 'travail', 'Au travail'],
  [actif().finTour('@a', 'quota'), 'quota', 'Attend le quota'],
  [verdict(false), 'corrige', 'À corriger'],
  [verdict(true), 'controle', 'Fusion'],
  [rendu().prevoirFusion('e'), 'controle', 'Fusion'],
  [rendu(), 'controle', 'À contrôler'],
  [actif().finTour('@a'), 'quota', 'Au repos'],
  [base(), 'prete', 'Prête'],
  [base().etape('p','x','X').dire('etape.retiree','toi',{}, { etapeId: 'x' }).dire('etape.reliee','toi',{ apres: ['x'] },{ etapeId: 'e' }), 'bloquee', 'Bloquée'],
  [base().etape('p','x','X').dire('etape.reliee','toi',{ apres: ['x'] },{ etapeId: 'e' }), 'attend', 'Attend'],
] as const)('teinte et mot %s %s %s', (r, teinte, mot) => {
  expect(teinteEtape(rejouer(faitsDe(r)), 'e')).toEqual({ teinte, mot })
})

test('union des tours dans une étape et entre étapes, pause, fermeture, silence et tour ouvert', () => {
  const r = actif().ouvrir('e', '@b', 'claude', 'controle').finTour('@a').fermer('@b')
    .etape('p', 'x', 'X').ouvrir('x', '@x').dire('fenetre.muette','app',{}, { fenetreId: '@x' }).tour('@a')
  const faits = faitsDe(r)
  const debut = faits.find(f => f.type === 'tour.commence')!.a
  const fin = faits.find(f => f.type === 'fenetre.fermee')!.a
  const dernier = faits.at(-1)!
  const pause = 7200000
  // Le tour de X a lieu pendant celui de A.
  for (const f of faits) {
    if (f.fenetreId === '@x') f.a = f.type === 'fenetre.muette' ? debut + 2000 : debut + 1000
  }
  dernier.a = fin + pause
  const etat = rejouer(faits)
  for (const suite of [100, 90000]) {
    const m = mesures(etat, faits, dernier.a + suite)
    expect(m.etapes.get('e')?.ms).toBe(fin - debut + suite)
    expect(m.etapes.get('x')?.ms).toBe(1000)
    expect(m.phases.get('p')?.ms).toBe(fin - debut + suite)
  }
  expect([0,3120000,3900000].map(dureeCase)).toEqual(['< 1 min','52 min','1 h 05'])
})

test('rejouer, rattachement, refus après réponse, jetons du chef entre deux phases', () => {
  const r = demande(verdict(false)).dire('demande.repondue','toi',{ demandeId: 'd', choix: 'Reprendre' })
    .etape('p','x','X').dire('jetons.releves','@a',{ nombre: 70, relus: 50 },{ fenetreId: '@a' })
    .dire('correction','toi',{}, { fenetreId: '@a', etapeId: 'x' })
    .ouvrir(undefined, '@chef', 'claude', 'chef').dire('jetons.releves','@chef',{ nombre: 30 },{ fenetreId: '@chef' })
    .phase('q','Suite').dire('jetons.releves','@chef',{ nombre: 8 },{ fenetreId: '@chef' })
  const faits = faitsDe(r)
  const etat = rejouer(faits.slice(0,-1))
  const m = mesures(etat, faits, faits.at(-2)!.a)
  expect(etat.etapes.get('e')?.retours).toBe(0)
  expect(m.etapes.get('e')).toMatchObject({ refus: 1, jetons: 0 })
  expect(m.etapes.get('x')).toMatchObject({ jetons: 70, relus: 50 })
  expect(m.phases.get('p')).toMatchObject({ jetons: 100, relus: 50, chef: 30, chefRelus: 0 })
  expect(m.phases.get('q')?.jetons).toBe(0)
  expect(phaseChoisie(etat,'e')).toBe('p')
  expect(phaseChoisie(etat,null)).toBe('q')
})

test('cinq genres, dépendances indirectes, cycles et limite de trois zones communes', () => {
  const r = base().ouvrir('e','@a').rendre('e','@a',null).etape('p','x','X',['e']).ouvrir('x','@x')
    .etape('p','y','Y',['e','x']).etape('p','z','Z',['e']).etape('p','b','B',['c']).etape('p','c','C',['b'])
  for (let i=0; i<5; i++) r.etape('p',String(i),'Même zone')
  const etat = rejouer(faitsDe(r))
  const etapes = [...etat.etapes.values()].map(e => ({ ...e, zone: ['src'] }))
  const l = relations(etat,etapes,new Map([['x',{ refus: 2 }]]))
  expect(new Set(l.map(x => x.genre))).toEqual(new Set(['fait','attente','cours','retour','lie']))
  expect(l.some(x => x.de === 'e' && x.vers === 'y')).toBe(false)
  const violets = l.filter(x => x.genre === 'lie')
  expect(violets.some(x => [x.de,x.vers].includes('e') || x.de === 'x' && x.vers === 'y')).toBe(false)
  for (const e of etapes) expect(violets.filter(x => x.de === e.id || x.vers === e.id).length).toBeLessThanOrEqual(3)
})

test.each([1, 16, 40, 100])('placement de %i étapes, couloirs et cases disjoints', async n => {
  const { placerPlein } = await import('../src/ecran/placement-plein.ts')
  const modele = rejouer(faitsDe(base())).etapes.get('e')!
  const etapes = Array.from({ length: n }, (_,i) => ({ ...modele, id: String(i), terminee: i%3===0,
    apres: [...(i>=5 ? [String(i-5)] : []), ...(i>=13 && i%5===0 ? [String(i-13)] : [])] }))
  const etat = { ...rejouer(faitsDe(base())), etapes: new Map(etapes.map(e => [e.id,e])) }
  const rel = relations(etat,etapes,new Map())
  const debut=performance.now()
  const plan=placerPlein(etapes,rel,1536,676)
  expect(performance.now()-debut).toBeLessThan(50)
  expect(plan).toEqual(placerPlein(etapes,rel,1536,676))
  expect(plan.cases.size).toBe(n)
  for (const [id,a] of plan.cases) for (const [autre,b] of plan.cases) {
    if (autre !== id && a.x === b.x) expect(a.y+a.h<=b.y || b.y+b.h<=a.y).toBe(true)
  }
  for (const l of plan.liens) {
    const obstacles=[...plan.cases].filter(([id]) => id !== l.de && id !== l.vers).map(([,c])=>c)
    const verifier=(x:number,y:number) => {
      if (obstacles.some(c => x>c.x && x<c.x+204 && y>c.y && y<c.y+c.h)) throw Error(`Trait derrière une case : ${l.de} → ${l.vers}`)
    }
    let x=0,y=0
    for (const m of l.d.matchAll(/([MCHV])([^MCHV]*)/g)) {
      const [a=0,b=0,c=0,d=0,e=0,f=0]=m[2]!.trim().split(/\s+/).map(Number)
      if (m[1]==='M') { x=a; y=b; continue }
      for (let k=0;k<=32;k++) {
        const t=k/32,s=1-t
        if(m[1]==='C') verifier(s**3*x+3*s*s*t*a+3*s*t*t*c+t**3*e,s**3*y+3*s*s*t*b+3*s*t*t*d+t**3*f)
        else if(m[1]==='H') verifier(s*x+t*a,y)
        else verifier(x,s*y+t*a)
      }
      if(m[1]==='C') { x=e; y=f } else if(m[1]==='H') x=a; else y=a
    }
  }
})

test('fenêtre étroite : six colonnes se resserrent au lieu de couper la dernière', async () => {
  const { placerPlein } = await import('../src/ecran/placement-plein.ts')
  const modele = rejouer(faitsDe(base())).etapes.get('e')!
  // Deux branches parallèles : rien ne s'empile, il faut vraiment six colonnes.
  const etapes = Array.from({ length: 12 }, (_, i) => ({ ...modele, id: String(i), terminee: false, apres: i < 2 ? [] : [String(i - 2 - i % 2), String(i - 1 - i % 2)] }))
  const etat = { ...rejouer(faitsDe(base())), etapes: new Map(etapes.map((e) => [e.id, e])) }
  const plan = placerPlein(etapes, relations(etat, etapes, new Map()), 1180, 460)
  expect(new Set([...plan.cases.values()].map((c) => c.x)).size).toBe(6)
  expect(plan.zoom).toBeGreaterThanOrEqual(.8)
  for (const c of plan.cases.values()) expect((c.x + 204) * plan.zoom).toBeLessThanOrEqual(1180)
})
