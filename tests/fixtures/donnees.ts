/** Le projet de la maquette, raconté en faits : nos écrans montrent la même chose qu'elle. */
import { readFileSync } from 'node:fs'
import type { EtatIa, Situation } from '../../src/partage/contrat.ts'
import type { Evenement } from '../../src/partage/evenements.ts'

const JOUR = 86_400_000
export const MAINTENANT = Date.parse('2026-12-24T18:10:00+01:00')
const sha = (n: number): string => (n * 7919 + 0x6b84144).toString(16).padStart(7, '0').padEnd(40, 'a')

export function projet(projetId: string, nom: string, o: { plein?: 'phase' | 'etats'; probleme?: boolean; demandes?: boolean; simple?: 'travail' | 'fini' } = {}): Evenement[] {
  if (o.plein) return projetPlein(projetId, o.plein === 'etats')
  const faits: Evenement[] = []
  let seq = projetId.charCodeAt(0) * 100_000
  let n = 0
  const noter = (a: number, type: string, acteur: string, donnees: unknown, reste: object = {}): void => {
    faits.push({ seq: ++seq, id: `${projetId}-${seq}`, a, projetId, type, acteur, source: acteur === 'toi' ? 'toi' : acteur === 'app' ? 'constate' : 'declare', donnees, ...reste } as unknown as Evenement)
  }
  const le = (jour: number, heure = 9): number => MAINTENANT - (24 - jour) * JOUR + (heure - 18) * 3_600_000
  const phase = (id: string, titre: string, a: number): void => noter(a, 'phase.creee', '@chef', { nom: titre }, { phaseId: id })
  const etape = (phaseId: string, id: string, code: string, titre: string, apres: string[], a: number, genre = 'tache'): void => noter(a, 'etape.creee', '@chef', { code, titre, genre, apres, zone: [] }, { phaseId, etapeId: id })
  const IAS = { Codex: ['codex', 'codex'], Antigravity: ['antigravity', 'antigravity'], Claude: ['claude', 'claude'] } as const
  const ouvrir = (nomF: string, ia: keyof typeof IAS, etapeId: string | undefined, a: number, role = 'realisation'): string => {
    const id = `${projetId}-f${nomF}${++n}`
    noter(a, 'fenetre.ouverte', nomF, { dossier: `C:\\t\\${nomF.slice(1)}`, outil: IAS[ia][1] }, { fenetreId: id, etapeId, ia: IAS[ia][0], role })
    noter(a + 1000, 'tour.commence', nomF, {}, { fenetreId: id, etapeId })
    return id
  }
  const repos = (id: string, nomF: string, a: number, fin = 'normale'): void => noter(a, 'tour.fini', nomF, { fin }, { fenetreId: id })
  const fermer = (id: string, a: number, raison = 'finie', resume?: string): void => noter(a, 'fenetre.fermee', 'app', { raison }, { fenetreId: id, ...(resume ? { resume } : {}) })
  const rendre = (etapeId: string, id: string, nomF: string, a: number, resume: string, fichiers = 6): string => {
    const commit = sha(++n)
    noter(a, 'etape.rendue', nomF, { commit, fichiers: [], nbFichiers: fichiers }, { etapeId, fenetreId: id, resume })
    return commit
  }
  const fusionner = (etapeId: string, commit: string, a: number): void => {
    noter(a, 'fusion.prevue', 'app', { operation: `op${++n}`, source: commit, base: sha(1) }, { etapeId })
    noter(a + 1000, 'travail.fusionne', 'app', { operation: `op${n}`, source: commit, commit: sha(++n) }, { etapeId })
  }
  /** Une étape menée de bout en bout par un seul agent. */
  const finie = (etapeId: string, i: number, de: number, a: number): void => {
    const nomF = `@a${++n}`
    const id = ouvrir(nomF, i % 2 ? 'Antigravity' : 'Codex', etapeId, de)
    const c = rendre(etapeId, id, nomF, a - 60_000, 'la tâche est faite')
    repos(id, nomF, a - 50_000)
    fusionner(etapeId, c, a - 40_000)
    fermer(id, a)
  }

  noter(le(8, 7), 'projet.cree', 'toi', { nom, dossier: `C:\\Projets\\${nom}`, branche: 'main', chef: 'claude' })
  if (o.simple !== undefined) {
    phase('s', 'P1 Première version', le(23))
    ;['Lecture', 'Nettoyage', 'Doublons', 'Écran', 'Export'].forEach((t, i) => etape('s', `s${i}`, `P1-${i + 1}`, t, i ? [`s${i - 1}`] : [], le(23, 10)))
    const faites = o.simple === 'fini' ? 5 : 3
    for (let i = 0; i < faites; i++) finie(`s${i}`, i, le(24, 9 + i), le(24, 10 + i))
    if (o.simple === 'travail') ouvrir('@iris', 'Claude', 's3', MAINTENANT - 8 * 60_000)
    return faits.sort((x, y) => x.a - y.a).map((e, i) => ({ ...e, seq: projetId.charCodeAt(0) * 100_000 + i }))
  }
  const chef = ouvrir('@chef', 'Claude', undefined, le(8, 8), 'chef')

  const T7 = [['Polices', 'Palette Prisme'], ['Réglages communs', 'Palette Néon', 'Palette Atelier', 'Palette Bento', 'Palette Aurore', 'Animations', 'Logo', 'Bande lumineuse'], ['Accueil et Quotas', 'Thème par écran', 'Barre du haut', 'Liste des agents', 'Écran Accueil', 'Écran Grille', 'Écran Focus', 'Écran Canvas'], ['Compte à rebours', 'Suivi des jetons', 'Graphiques', 'Panneau Graphify'], ['Nom affiché', 'Documentation']]
  phase('p7', 'P7 Refonte visuelle', le(8))
  T7.forEach((g, v) => g.forEach((t, j) => etape('p7', `p7-${v}-${j}`, `P7-${v}${j}`, t, v ? [`p7-${v - 1}-0`] : [], le(8, 9.2))))
  T7.forEach((g, v) => g.forEach((_, j) => finie(`p7-${v}-${j}`, v + j, le(8 + v * 0.6, 10) + j * 600_000, le(8 + v * 0.6, 14) + j * 900_000)))
  noter(le(11, 17), 'phase.terminee', '@chef', {}, { phaseId: 'p7' })
  phase('p7b', '7B Finitions', le(11, 17.5))
  ;['Finitions des écrans', 'Textes français', 'Contrôle visuel'].forEach((t, i) => etape('p7b', `b${i}`, `7B-${i}`, t, i ? ['b0'] : [], le(11, 17.6)))
  for (let i = 0; i < 3; i++) finie(`b${i}`, i, le(12 + i * 0.7), le(12.5 + i * 0.7))
  noter(le(14, 8), 'phase.terminee', '@chef', {}, { phaseId: 'p7b' })
  phase('p8', 'P8 Accueil et Full auto', le(14, 9))
  ;[['Tarifs des modèles', ''], ['Mode Full auto', ''], ['Accueil enrichi', 'c0'], ['Partage de la charge', 'c0'], ['Correctif Full auto', 'c1']].forEach(([t, d], i) => etape('p8', `c${i}`, `P8-${i}`, t!, d ? [d] : [], le(14, 9.1)))
  for (let i = 0; i < 5; i++) finie(`c${i}`, i, le(15 + i), le(17 + i))
  noter(le(22, 20), 'phase.terminee', '@chef', {}, { phaseId: 'p8' })

  phase('p9', 'P9 Mise en ligne privée', le(23))
  const E = (id: string, code: string, titre: string, apres: string[], genre = 'tache'): void => etape('p9', id, code, titre, apres, le(23, 9.1), genre)
  E('p90', 'P9-0', 'Finitions restantes', []); E('p93', 'P9-3', 'Infos perso', ['p90']); E('dec', 'Toi', 'Historique neuf ?', ['p93'], 'decision')
  E('p91', 'P9-1', 'Noms visibles', ['dec']); E('p92', 'P9-2', 'Liens et services', ['dec']); E('p94', 'P9-4', 'Fichiers du dépôt', ['dec'])
  E('p95', 'P9-5', 'README complet', ['p91', 'p92', 'p94']); E('p96', 'P9-6', 'Skills incluses', ['p94']); E('p97', 'P9-7', 'Tests complets', ['p95', 'p96']); E('p97b', 'P9-7b', 'Audit installeur', ['p96'])
  E('go', 'Toi', 'Ton accord final', ['p97', 'p97b'], 'decision'); E('p98', 'P9-8', 'Dépôt privé', ['go']); E('p99', 'P9-9', 'Ménage local', ['p98'])
  const controler = (etapeId: string, id: string, nomF: string, commit: string, a: number, corrections: string[] = []): void => noter(a, 'controle.rendu', nomF, { commit, conforme: corrections.length === 0, corrections }, { etapeId, fenetreId: id })

  const dusk = ouvrir('@dusk', 'Codex', 'p90', le(23, 9.5))
  const c0 = rendre('p90', dusk, '@dusk', le(23, 10.5), 'tests corrigés'); repos(dusk, '@dusk', le(23, 10.6))
  const koi = ouvrir('@koi', 'Antigravity', 'p90', le(23, 11), 'controle')
  controler('p90', koi, '@koi', c0, le(23, 11.4)); repos(koi, '@koi', le(23, 11.5)); fusionner('p90', c0, le(23, 11.6)); fermer(dusk, le(23, 11.7)); fermer(koi, le(23, 11.7))
  const owl = ouvrir('@owl', 'Antigravity', 'p93', le(23, 12))
  const c1 = rendre('p93', owl, '@owl', le(23, 14), 'audit des 3 746 fichiers'); repos(owl, '@owl', le(23, 14.1))
  const moth = ouvrir('@moth', 'Codex', 'p93', le(23, 14.3), 'controle')
  controler('p93', moth, '@moth', c1, le(23, 15), ['deux adresses oubliées']); repos(moth, '@moth', le(23, 15.1)); fermer(owl, le(23, 15.2))
  const basalt = ouvrir('@basalt', 'Antigravity', 'p93', le(23, 15.3))
  const c2 = rendre('p93', basalt, '@basalt', le(23, 16), 'audit corrigé'); controler('p93', moth, '@moth', c2, le(23, 16.4)); fusionner('p93', c2, le(23, 16.5)); fermer(basalt, le(23, 16.6)); fermer(moth, le(23, 16.6))
  noter(le(23, 17), 'demande.ouverte', '@chef', { demandeId: 'q0', genre: 'question', texte: 'Repartir d’un historique neuf ?', choix: ['Oui', 'Non'] }, { etapeId: 'dec', fenetreId: chef })
  noter(le(24, 8), 'demande.repondue', 'toi', { demandeId: 'q0', choix: 'Un historique neuf' }, { etapeId: 'dec', fenetreId: chef })
  const lynx = ouvrir('@lynx', 'Codex', 'p91', le(24, 9))
  const c3 = rendre('p91', lynx, '@lynx', le(24, 11), 'noms visibles remplacés'); repos(lynx, '@lynx', le(24, 11.1))
  const raven = ouvrir('@raven', 'Codex', 'p91', le(24, 11.2), 'controle')
  controler('p91', raven, '@raven', c3, le(24, 12), ['git.ts : nom interne, à ne pas changer', 'repo.ts : nom interne']); repos(raven, '@raven', le(24, 12.1))
  noter(le(24, 12.2), 'tour.commence', '@lynx', {}, { fenetreId: lynx, etapeId: 'p91' })
  const onyx = ouvrir('@onyx', 'Antigravity', 'p92', le(24, 9.3))
  const slate = ouvrir('@slate', 'Codex', 'p94', le(24, 9.5))
  if (o.demandes) {
    noter(le(24, 17.8), 'demande.ouverte', 'app', { demandeId: 'd2', genre: 'chef_arrete', texte: 'Quota Claude atteint jusqu’à 20 h 14. Deux étapes l’attendent.', choix: ['Reprendre', 'Confier à une autre IA'] })
    noter(le(24, 17.9), 'demande.ouverte', '@slate', { demandeId: 'd3', genre: 'fichier_suspect', texte: '@slate rend P9-4 avec un fichier qui ressemble à un secret ou qui est très gros : .env', choix: ['Ne pas l’inclure', 'L’inclure'] }, { etapeId: 'p94', fenetreId: slate })
  }
  noter(le(24, 18), 'demande.ouverte', '@lynx', { demandeId: 'q1', genre: 'accord', texte: 'Dans les messages envoyés aux agents, remplacer aussi l’ancien nom par « TDeck: » ?', choix: ['Autoriser', 'Toujours autoriser', 'Refuser'] }, { etapeId: 'p91', fenetreId: lynx })
  if (o.probleme) {
    noter(le(24, 17), 'tour.fini', '@onyx', { fin: 'erreur' }, { fenetreId: onyx, etapeId: 'p92' })
    fermer(slate, le(24, 17.1), 'app')
    noter(le(24, 17.2), 'etape.creee', 'toi', { code: 'P9-10', titre: 'Vérifier les images', genre: 'tache', apres: ['p93'], zone: [], ia: 'antigravity' }, { phaseId: 'p9', etapeId: 'x0' })
    noter(le(24, 17.3), 'demande.ouverte', 'app', { demandeId: 'fv', genre: 'feu_vert', texte: 'Lancer « Vérifier les images » ?', choix: ['Lancer'] }, { etapeId: 'x0' })
    etape('p9', 'p9n', 'P9-11', 'Fenêtre sans réponse', ['dec'], le(24, 17.3))
    const flint = ouvrir('@flint', 'Claude', 'p9n', le(24, 17.4))
    noter(le(24, 17.8), 'fenetre.muette', 'app', {}, { fenetreId: flint, etapeId: 'p9n', resume: '@flint' })
  }
  return faits.sort((x, y) => x.a - y.a).map((e, i) => ({ ...e, seq: projetId.charCodeAt(0) * 100_000 + i }))
}

const ia = (id: string, nom: string, cinq: [number, number], sem: [number, number], o: Partial<EtatIa> = {}): EtatIa => ({
  id, nom, outil: 'claude', service: false, installe: true, active: true, releve: MAINTENANT - 60_000,
  jauges: [{ utilise: cinq[0], fenetre: '5h', jusqua: MAINTENANT + cinq[1] * 1000 }, { utilise: sem[0], fenetre: 'semaine', jusqua: MAINTENANT + sem[1] * 1000 }], ...o,
})
export const situation = (projets: string[], reglages: Partial<Situation['reglages']> = {}): Situation => ({
  projets, enAttente: [], brouillons: [], activites: [], avertissements: [], vus: projets.map((id) => [id, 60, MAINTENANT - 8 * 3_600_000] as const), codexAttend: true,
  reglages: { accord: 'important', apparence: 'clair', verre: 'normal', terminal: 'normal', alerte: 'oui', preference: '', ...reglages },
  ias: [ia('claude', 'Claude', [62, 8040], [12, 508740]), ia('codex', 'Codex', [22, 13200], [41, 300000], { outil: 'codex' }), ia('antigravity', 'Antigravity', [18, 9000], [24, 200000], { outil: 'antigravity' }), ia('deepseek', 'DeepSeek', [0, 0], [0, 0], { service: true, active: false, jauges: [], releve: null })],
})
export const TERMINAL = ['\x1b[34m>\x1b[0m P9-1 : remplacer l’ancien nom dans tout ce qui est visible', '\x1b[32m✓\x1b[0m Titres, menus et installeur', '\x1b[33m!\x1b[0m Contrôle de @raven : 2 fichiers internes à remettre', '\x1b[32m✓\x1b[0m git.ts et repo.ts remis comme avant', '', '  Il reste le message automatique envoyé aux agents.', '╭──────────────────────────────────╮', '│ \x1b[38;2;200;200;200mtexte gris clair d’un outil\x1b[0m      │', '╰──────────────────────────────────╯', ''].join('\r\n')

/** Les heures fabriquent 98 minutes de travail, avec des tours qui se recouvrent. */
function projetPlein(projetId: string, avecEtats: boolean): Evenement[] {
  interface Exemple { code: string; titre: string; teinte: string; agent: string; ia: string; temps: string; jetons: string; refus: number; apres: string[] }
  const modele = JSON.parse(readFileSync(new URL('./donnees-maquette.json', import.meta.url),'utf8')) as { phase: string; projet: string; memesFichiers: string[][]; etapes: Exemple[] }
  const depart = MAINTENANT-98*60000
  const faits: Evenement[] = []
  function noter(min: number, type: string, donnees: unknown, reperes: object = {}, acteur='@chef') {
    faits.push({ projetId, seq: 0, id: `${projetId}-${faits.length}`, a: depart + min*60000, type, acteur, source: 'constate', donnees, ...reperes } as Evenement)
  }
  noter(-2,'projet.cree',{ nom:modele.projet, dossier:'C:\\Projets\\Projet-exemple', branche:'main', chef:'claude' },{},'toi')
  noter(-1,'phase.creee',{ nom:modele.phase },{ phaseId:'p' })
  noter(-1,'fenetre.ouverte',{ dossier:'chef', outil:'claude' },{ fenetreId:'chef', role:'chef', ia:'claude' })
  noter(1,'jetons.releves',{ nombre:18000, relus:100000 },{ fenetreId:'chef' })
  const debuts: Record<string,number> = { S1:0,E4:14,E2:12,F1:32,E1:60,E3:46,F3:80,S2:18,F2:24,I1:49 }
  const exemples = [...modele.etapes]
  if (avecEtats) for (const [i,teinte] of ['prete','bloquee','retiree','echoue','fige','interrompu','toi','repos','fusion','a-controler','a-corriger'].entries()) {
    exemples.push({ code:teinte, titre:'Exemple', teinte, agent:'@iris', ia:'Codex', temps:'5 min',jetons:'12 k',refus:0,apres: teinte==='bloquee'?['retiree']:[] })
    debuts[teinte]=i+10
  }
  for (const e of exemples) {
    const etapeId=e.code, fenetreId=e.code+'-a', f={ etapeId,fenetreId }, ctl={ etapeId,fenetreId:e.code+'-c' }
    const zone=modele.memesFichiers.flatMap((paire,i)=>paire.includes(e.code)?[`src/commun${i}`]:[])
    noter(-.5,'etape.creee',{ code:e.code,titre:e.titre,genre:'tache',apres:e.apres,zone },{ etapeId,phaseId:'p' })
    if(e.teinte==='retiree') noter(0,'etape.retiree',{}, { etapeId },'toi')
    if(['attend','prete','bloquee','retiree'].includes(e.teinte)) continue
    const a=debuts[e.code]!, ia=e.ia.toLowerCase(), fin=a+(parseInt(e.temps)||9)
    const controle=e.teinte==='controle'
    noter(a,'fenetre.ouverte',{ outil:ia,dossier:e.code },{ ...f,role:'realisation',ia },controle?'@iris':e.agent)
    noter(a,'tour.commence',{},f)
    if(e.refus || controle || ['fusion','a-controler','a-corriger'].includes(e.teinte)) {
      noter(a+.01,'etape.rendue',{ commit:sha(1),fichiers:['src'],nbFichiers:1 },f)
      if(e.teinte!=='a-controler') {
        noter(a+.02,'fenetre.ouverte',{ outil:ia,dossier:e.code },{ ...ctl,role:'controle',ia },controle?e.agent:'@audit')
        noter(a+.02,'tour.commence',{},ctl)
        for(let i=0;i<e.refus;i++) {
          const t=a+.03+i*.01
          noter(t,'etape.rendue',{ commit:sha(i+2),fichiers:['src'],nbFichiers:1 },f)
          noter(t,'controle.rendu',{ commit:sha(i+2),conforme:false,corrections:['Revoir'] },ctl)
        }
        if(e.teinte==='fusion'||e.teinte==='a-corriger') noter(a+.1,'controle.rendu',{ commit:sha(1),conforme:e.teinte==='fusion',corrections:[] },ctl)
        if(controle) noter(a+.1,'etape.rendue',{ commit:sha(99),fichiers:['src'],nbFichiers:1 },f)
        else { noter(a+.2,'tour.fini',{ fin:'normale' },ctl); noter(a+.2,'fenetre.fermee',{ raison:'finie' },ctl) }
      }
    }
    noter(a+.4,'jetons.releves',{ nombre:parseInt(e.jetons)*200, relus:parseInt(e.jetons)*800 },f)
    if(e.teinte==='travail'||e.teinte==='corrige') continue
    if(e.teinte==='fige') { noter(fin,'fenetre.muette',{},f); continue }
    if(e.teinte==='toi') { noter(fin,'demande.ouverte',{ demandeId:'d',genre:'question',texte:'Continuer ?',choix:['Oui'] },f); continue }
    const cause = { quota:'quota', echoue:'erreur', interrompu:'echap' }[e.teinte] ?? 'normale'
    noter(controle?a+.2:fin,'tour.fini',{ fin:cause,...(cause==='quota'?{ jusqua:Date.parse('2026-12-24T19:40:00+01:00') }:{}) },f)
    if(e.teinte==='fini') {
      noter(fin,'etape.rendue',{ commit:sha(100),fichiers:['src'],nbFichiers:1 },f)
      noter(fin,'fusion.prevue',{ operation:e.code,source:sha(100),base:sha(0) },{ etapeId })
      noter(fin,'travail.fusionne',{ operation:e.code,source:sha(100),commit:sha(101) },{ etapeId })
      noter(fin,'fenetre.fermee',{ raison:'finie' },f)
    }
  }
  return faits.sort((a,b)=>a.a-b.a).map((f,i)=>({ ...f,seq:i+1 }))
}
