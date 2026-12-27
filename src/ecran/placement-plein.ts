import type { Etape } from '../partage/etat.ts'
import type { Relation } from './liens.ts'
import { tracer, type CasePlacee, type Lien } from './placement.ts'
import { vagues } from './vue.ts'

export const LARGEUR_PLEIN = 204
const PAS = 255
/** Au plus serré, il reste la place d'une boucle de refus et d'une flèche entre deux colonnes. */
const PAS_MIN = 240
/** Le lien violet passe plus au large que les flèches qui arrivent dans la case. */
const LARGE = 44
const ECART = 13
interface Bloc { ids: string[]; h: number; y: number; rang: number; voisins: Bloc[] }
interface Passage { r: Relation; chemin: Bloc[]; inverse: boolean }
export interface PlanPlein { l: number; h: number; cases: Map<string, CasePlacee>; liens: Lien[]; zoom: number }

export function placerPlein(etapes: readonly Etape[], relations: readonly Relation[], largeur: number, hauteur: number): PlanPlein {
  const avecRefus = new Set(relations.filter(r => r.genre === 'retour').map(r => r.de))
  const niveaux = vagues(etapes)
  const suites = new Map<string, number>()
  for (const e of etapes) for (const id of e.apres) suites.set(id, (suites.get(id) ?? 0) + 1)
  function essayer(empiler: boolean, reduire: boolean, pas = PAS): PlanPlein {
    const colonnes: Bloc[][] = []
    const hauteurDe = (e: Etape) => reduire && e.terminee ? 46 : 82
    const blocs = new Map<string, Bloc>()
    const niveau = new Map<string, number>()
    const ordre = new Map(etapes.map((e,i) => [e.id,i]))
    const parVague = [...etapes].sort((a,b) => niveaux.get(a.id)! - niveaux.get(b.id)!)
    function ajouter(col: number, ids: string[], h: number, rang: number) {
      const bloc: Bloc = { ids, h, rang, y: 0, voisins: [] }
      ;(colonnes[col] ??= []).push(bloc)
      return bloc
    }
    for (const e of parVague) {
      const parent = e.apres[0] ?? ''
      const avant = blocs.get(parent)
      const colonneAvant = colonnes[niveau.get(parent) ?? -1] ?? []
      const hauteurEmpilee = colonneAvant.reduce((h,b) => h + b.h + ECART, 0) + hauteurDe(e) + 18
      const replier = hauteurEmpilee + 10 <= hauteur / .8 && empiler && e.apres.length === 1 && suites.get(parent) === 1 && avant && avant.ids.length === 1
      const col = replier ? niveau.get(parent)! : empiler ? Math.max(-1, ...e.apres.map(id => niveau.get(id) ?? -1)) + 1 : niveaux.get(e.id)!
      const bloc = replier ? avant : ajouter(col, [], 0, ordre.get(e.id)!)
      bloc.h += hauteurDe(e) + (bloc.ids.length ? 18 : 0)
      bloc.ids.push(e.id)
      blocs.set(e.id, bloc)
      niveau.set(e.id, col)
    }
    for (let i=0; i<colonnes.length; i++) colonnes[i] ??= []
    const passages: Passage[] = []
    for (const r of relations) {
      const ca = niveau.get(r.de)!, cb = niveau.get(r.vers)!
      const inverse = ca > cb
      const chemin = [blocs.get(inverse ? r.vers : r.de)!]
      for (let i = Math.min(ca,cb)+1; i < Math.max(ca,cb); i++) chemin.push(ajouter(i, [], 28, etapes.length + passages.length))
      chemin.push(blocs.get(inverse ? r.de : r.vers)!)
      if (chemin[0] !== chemin.at(-1)) for (let i=1; i<chemin.length; i++) {
        chemin[i-1]!.voisins.push(chemin[i]!)
        chemin[i]!.voisins.push(chemin[i-1]!)
      }
      passages.push({ r, chemin, inverse })
    }
    const somme = (c: Bloc[]) => c.reduce((n,b) => n + b.h + ECART, -ECART)
    const haut = Math.max(82, ...colonnes.map(somme))
    const centre = (b: Bloc) => b.y + b.h/2
    const cible = (b: Bloc) => b.voisins.length ? b.voisins.reduce((s,v) => s+centre(v),0)/b.voisins.length : centre(b)
    for (const c of colonnes) {
      let y = (haut - somme(c))/2
      for (const b of c) { b.y = y; y += b.h + ECART }
    }
    for (let passe=0; passe<4; passe++) for (const c of passe%2 ? [...colonnes].reverse() : colonnes) {
      const buts = new Map(c.map(b => [b,cible(b)]))
      c.sort((a,b) => buts.get(a)! - buts.get(b)! || a.rang - b.rang)
      let y = 0
      for (const b of c) { b.y = Math.max(y, buts.get(b)! - b.h/2); y = b.y+b.h+ECART }
      y = haut
      for (let i=c.length-1;i>=0;i--) { const b=c[i]!; b.y=Math.min(b.y,y-b.h); y=b.y-ECART }
    }
    const cases = new Map<string, CasePlacee>()
    const parId = new Map(etapes.map(e => [e.id,e]))
    for (const [i,c] of colonnes.entries()) for (const b of c) {
      let y=b.y+5
      for (const id of b.ids) {
        const h=hauteurDe(parId.get(id)!)
        cases.set(id,{ x: 28+i*pas, y, h })
        y+=h+18
      }
    }
    const liens = passages.map(({ r, chemin, inverse }): Lien => {
      const a = cases.get(r.de)!, b = cases.get(r.vers)!
      if (r.genre === 'retour' || a.x === b.x && chemin[0] !== chemin.at(-1)) return tracer(r,a,b,LARGEUR_PLEIN,0,LARGE)
      if (a.x === b.x) return { ...r, d: `M${a.x+102} ${a.y+a.h}V${b.y-1}` }
      // Dans une colonne traversée, le trait reste à mi-hauteur du couloir vide.
      const sens = inverse ? -1 : 1
      let x = a.x + (inverse ? 0 : LARGEUR_PLEIN)
      let y = a.y + Math.min(a.h-5,58)
      let d = `M${x} ${y}`
      const premierX = x
      if (!inverse && avecRefus.has(r.de)) { x += 31; d += `H${x}` }
      const relier = (finX: number, finY: number) => {
        const m = (x+finX)/2
        d += `C${m} ${y} ${m} ${finY} ${finX} ${finY}`
        x=finX; y=finY
      }
      const inter = chemin.slice(1,-1)
      if (inverse) inter.reverse()
      for (const [i,bloc] of inter.entries()) {
        relier(premierX + sens*((i+1)*pas-LARGEUR_PLEIN), centre(bloc)+5)
        x += sens*LARGEUR_PLEIN
        d += `H${x}`
      }
      const fin = b.x + (inverse ? LARGEUR_PLEIN+1 : -1)
      const marge = inverse && avecRefus.has(r.vers) ? 31 : 0
      relier(fin + marge, b.y+Math.min(b.h-5,58))
      if (marge) d += `H${fin}`
      return { ...r, d }
    })
    const l = Math.max(1,colonnes.length)*pas+8, h = haut+10
    return { l,h,cases,liens,zoom: Math.min(1.25,largeur/l,hauteur/h) }
  }
  let plan = essayer(false,false)
  if (plan.zoom < .8) plan=essayer(true,false)
  if (plan.zoom < .8) plan=essayer(true,true)
  // Il manque peu en largeur : on resserre les colonnes plutôt que de couper la dernière.
  const colonnesPlan = Math.round((plan.l-8)/PAS)
  const pasJuste = Math.floor((largeur/.8-8)/colonnesPlan)
  if (plan.l*.8 > largeur && pasJuste >= PAS_MIN) plan=essayer(true,true,pasJuste)
  // Les colonnes très hautes continuent à droite. Un couloir commun au-dessus
  // des cases accueille les dépendances qui traversent plusieurs colonnes.
  if (plan.h*.8 > hauteur && hauteur >= 100) {
    const colonnes = new Map<number, [string,CasePlacee][]>()
    for (const entree of plan.cases) {
      const col = colonnes.get(entree[1].x) ?? []
      col.push(entree)
      colonnes.set(entree[1].x,col)
    }
    const cases = new Map<string,CasePlacee>()
    const limite = hauteur/.8-5
    let x = 28
    let h = 0
    for (const [,col] of [...colonnes].sort((a,b)=>a[0]-b[0])) {
      let y = 33
      for (const [id,c] of col.sort((a,b)=>a[1].y-b[1].y)) {
        if (y+c.h>limite && y>33) { x+=PAS; y=33 }
        cases.set(id,{ x,y,h:c.h })
        h=Math.max(h,y+c.h+5)
        y+=c.h+ECART
      }
      x+=PAS
    }
    const liens = relations.map((r): Lien => {
      const a=cases.get(r.de)!, b=cases.get(r.vers)!
      if (r.genre==='retour' || a.x===b.x) return tracer(r,a,b,LARGEUR_PLEIN,0,LARGE)
      const inverse = a.x>b.x
      const debut = a.x+(inverse?0:LARGEUR_PLEIN), fin=b.x+(inverse?LARGEUR_PLEIN:0)
      const y1=a.y+Math.min(58,a.h-5), y2=b.y+Math.min(58,b.h-5)
      const sens=inverse?-1:1
      if (Math.abs(a.x-b.x)===PAS) {
        return tracer(r,a,b,LARGEUR_PLEIN,avecRefus.has(inverse ? r.vers : r.de) ? 31 : 0)
      }
      return { ...r,d:`M${debut} ${y1}H${debut+sens*31}V18H${fin-sens*12}V${y2}H${fin}` }
    })
    plan = { cases,liens,h,l:x-20,zoom:.8 }
  }
  plan.zoom = Math.max(.8,plan.zoom)
  return plan
}
