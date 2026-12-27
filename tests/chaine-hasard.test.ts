/**
 * Des projets au hasard, avec des pannes bien plus fréquentes que dans la vraie vie.
 * Ce qui doit rester vrai : le projet va au bout, rien n'est fusionné sans contrôle, rien ne l'est deux fois,
 * et si tout s'arrête, l'utilisateur le sait.
 */
import { expect, it } from 'vitest'
import { appliquer, ETAT_VIDE, etatEtape, fenetresOuvertes, type Etape, type FenetreConnue } from '../src/partage/etat.ts'
import type { ResultatFusion } from '../src/principal/git.ts'
import { hasard } from './aide.ts'
import { Monde } from './monde.ts'

const PROJETS = Number(process.env['PROJETS'] ?? 150)

async function jouer(graine: number, fullAuto: boolean): Promise<{ fini: boolean; tours: number; demandes: number }> {
  const R = hasard(graine)
  const chance = (p: number): boolean => R() < p
  const m = new Monde()
  if (fullAuto) m.accord = 'jamais'
  let demandes = 0
  let versions = 0
  // Un redémarrage remet tout le monde au travail : sans lui, on voit si l'app relance bien elle-même.
  const redemarrages = graine % 3 === 0
  const nb = 2 + Math.floor(R() * 6)
  const c = () => m.chaine
  const appeler = async (f: FenetreConnue, outil: string, a: Record<string, unknown> = {}) => {
    const r = await c().appeler(f.id, outil, a)
    r.apresEnvoi?.()
    return r
  }
  try {
    c().donnerConsigne('Projet au hasard')
    const premier = fenetresOuvertes(c().etat)[0]!
    c().tourCommence(premier.id)
    await appeler(premier, 'creer_phase', { nom: 'P1 Tout' })
    for (let i = 1; i <= nb; i++) {
      const apres = Array.from({ length: i - 1 }, (_, k) => `P1-${k + 1}`).filter(() => chance(0.3)).slice(-2)
      await appeler(premier, 'creer_etape', { titre: `Étape ${i}`, apres, zone: chance(0.4) ? [`src/${Math.floor(R() * 3)}`] : [], genre: chance(0.1) ? 'decision' : 'tache' })
    }

    const travailChef = async (f: FenetreConnue): Promise<void> => {
      for (const e of [...c().etat.etapes.values()]) {
        if (chance(0.12)) continue // il oublie parfois quelque chose
        const s = etatEtape(c().etat, e.id)!
        const ouvrir = (role: string) => appeler(f, 'ouvrir_fenetre', { etape: e.code, ia: 'codex', role, consigne: 'va', malgre_zone: chance(0.5), ...(role === 'realisation' && chance(0.5) ? { controle: { ia: chance(0.5) ? 'claude' : 'antigravity', consigne: 'vérifie' } } : {}) })
        if (s.nom === 'a_venir' && s.cause?.type === 'prete') {
          if (e.genre !== 'decision') await ouvrir('realisation')
          else if (fullAuto) await appeler(f, 'rendre_etape', { etape: e.code, resume: 'choix' })
          else await appeler(f, 'demander_a_tony', { question: '?', choix: ['a', 'b'], etape: e.code })
        }
        if (s.nom === 'a_venir' && s.cause?.type === 'bloquee_par') await appeler(f, 'modifier_etape', { etape: e.code, apres: [] })
        if (s.nom === 'patiente' && s.cause?.type === 'controle') await ouvrir('controle')
        if (s.nom === 'patiente' && s.cause?.type === 'fusion') await appeler(f, 'fusionner_etape', { etape: e.code })
        if (s.nom === 'patiente' && (s.cause?.type === 'repos' || s.cause?.type === 'correction')) for (const w of fenetresOuvertes(c().etat)) if (w.etapeId === e.id && w.role === 'realisation') await appeler(f, 'envoyer_message', { a: w.nom, sujet: 'Alors ?', texte: 'Termine' })
        // Il suit le conseil de l'app : remplacer un agent endormi.
        if (chance(0.2)) for (const w of fenetresOuvertes(c().etat)) if (w.etapeId === e.id && w.tour === null && w.derniereFin !== null && !(e.rendu?.fenetreId === w.id && e.verdict === null && e.renvoi === null) && !(w.role === 'controle' && e.verdict !== null)) await appeler(f, 'fermer_fenetre', { nom: w.nom })
        if (chance(0.1)) await appeler(f, 'fusionner_etape', { etape: e.code }) // il va trop vite
        if (s.nom === 'interrompu' || s.nom === 'patiente' || s.nom === 'echoue') await ouvrir(e.rendu?.commit != null && e.verdict === null && e.renvoi === null ? 'controle' : 'realisation')
      }
    }
    const travail = async (f: FenetreConnue, e: Etape): Promise<void> => {
      if (chance(0.12)) return // finit sans rien rendre
      if (f.role === 'controle') return void (await appeler(f, 'controler_etape', chance(0.3) ? { conforme: false, corrections: ['encore'], ...(chance(0.2) ? { ailleurs: ['autre fichier'] } : {}) } : { conforme: true }))
      if (chance(0.85) && existe(f)) m.depot.modifies.get(f.dossier)!.add(`f${++versions}.ts`)
      const r = await appeler(f, 'rendre_etape', { resume: 'fait' })
      if (r.refus && e.rendu === null) await appeler(f, 'rendre_etape', { resume: 'fait', sans_fichier: 'rien à faire' })
    }
    const existe = (f: FenetreConnue): boolean => m.depot.modifies.has(f.dossier)

    for (let tour = 1; tour <= 4000; tour++) {
      m.passer(5000)
      m.depot.resultats = chance(0.25) ? [([{ etat: 'conflit', fichiers: ['a'] }, { etat: 'tests', sortie: 'x' }, { etat: 'main_a_bouge' }, new Error('git')] as (ResultatFusion | Error)[])[Math.floor(R() * 4)]!] : []
      if (chance(0.02)) for (const ia of ['claude', 'codex', 'antigravity']) { if (chance(0.3)) m.vides.add(ia); else m.vides.delete(ia); if (chance(0.3)) m.reserve.add(ia); else m.reserve.delete(ia) }
      if (chance(0.005)) { const e = [...c().etat.etapes.values()].find((x) => x.fusion !== null); if (e) await c().annulerFusion(e.id) }
      if (redemarrages && chance(0.01)) {
        m.redemarrer()
        await c().reprendre()
        // l'utilisateur clique « Reprendre » sur les cases interrompues.
        for (const f of [...c().etat.fenetres.values()]) if (!f.ouverte && f.derniereFin === 'arret' && !c().etat.etapes.get(f.etapeId ?? '')?.terminee) c().reprendreFenetre(f.id)
        const chef = [...c().etat.fenetres.values()].findLast((f) => f.role === 'chef')!
        if (!chef.ouverte) c().reprendreFenetre(chef.id)
        for (const f of fenetresOuvertes(c().etat)) c().tourCommence(f.id)
      }
      for (const f of fenetresOuvertes(c().etat)) {
        if (c().etat.fenetres.get(f.id)?.ouverte !== true) continue
        if (f.tour === null) {
          if (m.journal.messagesNonLus(f.id).length === 0 || chance(0.4)) continue
          c().tourCommence(f.id) // réveillé
          if (chance(0.95)) await appeler(f, 'lire_messages')
          continue
        }
        if (chance(0.5)) continue // il réfléchit
        if (chance(0.03)) {
          // Figé : l'app relance d'abord, puis prévient ; l'utilisateur peut aussi le remplacer.
          if (chance(0.5)) c().relance(f.id)
          else if (chance(0.7) || f.role === 'chef') c().agentFige(f.id)
          else await c().remplacerFenetre(f.id)
          continue
        }
        if (chance(0.03)) {
          c().fenetreMorte(f.id, 1)
          continue
        }
        const e = f.etapeId === null ? undefined : c().etat.etapes.get(f.etapeId)
        await (e === undefined ? travailChef(f) : travail(f, e))
        if (c().etat.fenetres.get(f.id)?.ouverte) c().tourFini(f.id, chance(0.02) ? 'erreur' : chance(0.03) ? 'quota' : 'normale', { dernierTexte: 'fini', jusqua: m.a + 60_000 * Math.ceil(R() * 30) })
      }
      for (const nouvelle of fenetresOuvertes(c().etat)) if (nouvelle.tour === null && nouvelle.derniereFin === null) c().tourCommence(nouvelle.id)
      for (const d of [...c().etat.demandes.values()]) {
        if (!chance(0.2)) continue
        demandes++
        c().repondre(d.id, d.choix[d.genre === 'trois_retours' ? Math.floor(R() * 3) : 0]!)
      }
      c().surveiller()
      if (tour % 7 === 0) await m.calme()

      if ([...c().etat.etapes.values()].every((e) => e.terminee || e.retiree)) {
        await m.calme()
        verifier(m)
        return { fini: true, tours: tour, demandes }
      }
    }
    const e = c().etat
    throw new Error(`graine ${graine} bloquée :\n${[
      ...[...e.etapes.values()].filter((x) => !x.terminee && !x.retiree).map((x) => `${x.code} ${x.genre} ${JSON.stringify(etatEtape(e, x.id))} apres=${x.apres.map((a) => e.etapes.get(a)?.code)} retours=${x.retours} rendu=${x.rendu?.commit?.slice(0, 6)} verdict=${x.verdict?.conforme} renvoi=${x.renvoi}`),
      ...fenetresOuvertes(e).map((f) => `${f.nom} ${f.role} ${e.etapes.get(f.etapeId ?? '')?.code} tour=${f.tour !== null} fin=${f.derniereFin} nonLus=${m.journal.messagesNonLus(f.id).length}`),
      ...[...e.demandes.values()].map((d) => `demande ${d.genre}`), ...[...e.operations.values()].map((o) => `operation ${o.nature}`),
      ...m.journal.lire('p').slice(-25).map((f) => `${f.seq} ${f.type} ${f.acteur} ${f.resume ?? ''}`), ...m.erreurs.map(String)].join('\n')}`)
  } finally {
    m.fermer()
  }
}

function verifier(m: Monde): void {
  const faits = m.journal.lire('p')
  let etat = ETAT_VIDE
  for (const f of faits) {
    const suite = appliquer(etat, f)
    if (suite.anomalies > etat.anomalies) throw new Error(`fait incohérent : ${JSON.stringify(faits.filter((x) => x.seq <= f.seq && (x.etapeId === f.etapeId || x.fenetreId === f.fenetreId)).slice(-9).map((x) => [x.seq, x.type, x.acteur, x.donnees]), null, 1)}`)
    etat = suite
  }
  expect(m.chaine.etat.operations.size).toBe(0)
  expect(m.journal.etat('p')).toEqual(m.chaine.etat)
  for (const e of m.chaine.etat.etapes.values()) {
    const fusions = faits.filter((f) => f.type === 'travail.fusionne' && f.etapeId === e.id)
    expect(fusions.length).toBeLessThanOrEqual(1 + faits.filter((f) => f.type === 'fusion.annulee' && f.etapeId === e.id).length)
    const fusion = fusions.at(-1)
    if (fusion?.type !== 'travail.fusionne') continue
    const verdict = faits.findLast((f) => f.type === 'controle.rendu' && f.etapeId === e.id && f.seq < fusion.seq)
    const rendu = faits.findLast((f) => f.type === 'etape.rendue' && f.etapeId === e.id && f.seq < fusion.seq)
    expect(verdict).toMatchObject({ donnees: { conforme: true, commit: fusion.donnees.source } })
    expect(verdict!.acteur).not.toBe(rendu!.acteur)
    const ia = (f: typeof verdict) => m.chaine.etat.fenetres.get(f!.fenetreId!)!.ia
    expect(ia(verdict)).not.toBe(ia(rendu))
    // Rien n'a commencé avant la fin des étapes précédentes.
    const debut = faits.find((f) => f.type === 'fenetre.ouverte' && f.etapeId === e.id)!
    const reliee = faits.findLast((f) => f.type === 'etape.reliee' && f.etapeId === e.id && f.seq < debut.seq)
    const apres = reliee?.type === 'etape.reliee' ? reliee.donnees.apres : (faits.find((f) => f.type === 'etape.creee' && f.etapeId === e.id) as { donnees: { apres: string[] } }).donnees.apres
    for (const a of apres) expect(faits.some((f) => f.seq < debut.seq && f.etapeId === a && ['travail.fusionne', 'etape.rendue', 'demande.repondue'].includes(f.type))).toBe(true)
  }
}

for (const fullAuto of [false, true]) {
  it(`${PROJETS} projets au hasard${fullAuto ? ', full auto' : ''} : tous vont au bout`, async () => {
    let tours = 0
    let demandes = 0
    for (let g = 1; g <= PROJETS; g++) {
      const r = await jouer(g + (fullAuto ? 1e6 : 0), fullAuto)
      expect(r.fini, `graine ${g}`).toBe(true)
      tours += r.tours
      demandes += r.demandes
    }
    console.log(`${PROJETS} projets, ${(tours / PROJETS).toFixed(0)} tours en moyenne, ${(demandes / PROJETS).toFixed(1)} demandes à Tony par projet`)
  }, 600_000)
}
