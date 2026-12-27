import { useState, type FormEvent, type ReactNode } from 'react'
import type { RefusProjet, Situation } from '../partage/contrat.ts'
import { Choix, Etat, Point, useNav } from './commun.tsx'
import { demander, dire, faire } from './magasin.ts'
import type { Signe } from './vue.ts'

export type Dossier = { dossier: string; examen: 'ok' | RefusProjet }
const REFUS: Record<RefusProjet, string> = {
  absent: 'Ce dossier n’existe plus',
  sans_git: 'Pas encore suivi par Git : Cadran s’en charge au démarrage',
  sans_commit: 'Pas encore d’enregistrement Git : Cadran s’en charge au démarrage',
  pas_racine: 'Ce dossier est à l’intérieur d’un projet Git : choisis le dossier principal',
  sans_branche: 'Ce projet n’est sur aucune branche : ouvre sa branche principale d’abord',
  sous_modules: 'Ce projet contient d’autres projets Git : Cadran ne sait pas encore les gérer',
  deja_ajoute: 'Ce projet est déjà dans Cadran',
}
const reparable = (e: Dossier['examen']): boolean => e === 'ok' || e === 'sans_git' || e === 'sans_commit'

export const choisirDossier = (): Promise<Dossier | null> => demander('choisirDossier', {})

export function NouveauProjet({ situation, depart, fermer }: { situation: Situation; depart: Dossier | null; fermer: () => void }): ReactNode {
  const nav = useNav()
  const [d, poserDossier] = useState(depart)
  const [consigne, poserConsigne] = useState('')
  const pretes = situation.ias.filter((i) => i.installe && i.active)
  const [chef, poserChef] = useState(pretes[0]?.id ?? 'claude')
  const [preparer, poserPreparer] = useState('')
  const [tester, poserTester] = useState('')
  const [enCours, poserEnCours] = useState(false)
  const demarrer = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (d === null || !reparable(d.examen) || enCours) return
    poserEnCours(true)
    try {
      const r = await demander('ajouterProjet', { dossier: d.dossier, chef, preparer, tester, consigne, initialiser: d.examen !== 'ok' })
      if ('refus' in r) return poserDossier({ ...d, examen: r.refus })
      fermer()
      nav.aller({ vue: 'canvas', projetId: r.projetId, etapeId: null, fenetreId: null })
    } catch (x) {
      dire((x as Error).message)
    } finally {
      poserEnCours(false)
    }
  }
  return (
    <div className="voile">
      <form role="dialog" aria-label="Nouveau projet" className="verre boite" onSubmit={(e) => void demarrer(e)} onKeyDown={(e) => e.key === 'Escape' && fermer()}>
        <h1>Nouveau projet</h1>
        <div className="libelle">
          <b>Dossier</b>
          <div className="dossier">
            <span className="mono" style={{ fontWeight: 400 }}>{d?.dossier ?? <span className="mut">Aucun dossier choisi</span>}</span>
            <button type="button" className="b trait discret" onClick={() => void choisirDossier().then((x) => x && poserDossier(x))}>Choisir</button>
          </div>
          {d !== null && <span className={`petit etat c-${d.examen === 'ok' ? 'done' : 'wait'}`} style={{ fontWeight: 400, gap: 8 }}><span className={`st ${d.examen === 'ok' ? 'done' : 'wait'}`} />{d.examen === 'ok' ? 'Suivi par Git' : REFUS[d.examen]}</span>}
        </div>
        <label className="libelle">Ta consigne<textarea className="champ" rows={3} placeholder="Ce que tu veux obtenir" value={consigne} onChange={(e) => poserConsigne(e.target.value)} /></label>
        <div className="ligne"><b>Chef d’équipe</b><Choix nom="Chef d’équipe" classe="sur-carte" options={pretes.map((i) => [i.id, i.nom] as const)} valeur={chef} choisir={poserChef} /></div>
        <div className="deux">
          <label className="libelle">Préparer un dossier avec<input type="text" className="champ" placeholder="npm install" value={preparer} onChange={(e) => poserPreparer(e.target.value)} /></label>
          <label className="libelle">Tester avec<input type="text" className="champ" placeholder="npm test" value={tester} onChange={(e) => poserTester(e.target.value)} /></label>
        </div>
        <div className="fin"><button type="button" className="b" style={{ padding: '0 18px' }} onClick={fermer}>Annuler</button><button type="submit" className="b plein" disabled={d === null || !reparable(d.examen) || pretes.length === 0 || enCours}>Démarrer</button></div>
      </form>
    </div>
  )
}

const OUTILS = [['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']] as const

export function PremierLancement({ situation, ouvrir }: { situation: Situation; ouvrir: (d: Dossier) => void }): ReactNode {
  return (
    <main className="page">
      <div className="colonne etroite accueil">
        <h1 className="titre">Ouvre ton premier projet</h1>
        <p style={{ fontSize: 17, maxWidth: '52ch' }}>Choisis un dossier. Cadran y ouvre tes agents, chacun dans sa copie du projet, et garde l’historique de ce qu’ils font.</p>
        <button className="b plein" style={{ alignSelf: 'flex-start', padding: '0 22px' }} onClick={() => void choisirDossier().then((d) => d && ouvrir(d))}>Choisir un dossier</button>
        <section className="carte verifs">
          <h2>Tes IA</h2>
          {OUTILS.map(([id, nom]) => {
            const installe = situation.ias.some((i) => i.outil === id && i.installe)
            const [signe, info, geste]: [Signe, string, string | null] = !installe ? ['queue', 'Pas installé', null] : id === 'codex' && situation.codexAttend ? ['wait', 'Approuve les alertes une fois dans son terminal', 'Ouvrir'] : ['done', 'Prêt', null]
            return <div key={id} className="verif"><Point signe={signe} /><b>{nom}</b><span className="mut">{info}</span>{geste !== null && <button className="b trait discret" onClick={() => faire('ouvrirOutil', { outil: id })}>{geste}</button>}</div>
          })}
        </section>
      </div>
    </main>
  )
}

const MODELES = { deepseek: ['DeepSeek', 'https://api.deepseek.com/anthropic'], ollama: ['Ollama', 'http://localhost:11434'], cloud: ['Ollama Cloud', 'https://ollama.com'], autre: ['Autre', ''] } as const

/** « Connecter une autre IA » : un service au format Anthropic, joué par Claude Code. */
export function AutreIa({ fermer }: { fermer: () => void }): ReactNode {
  const [genre, poserGenre] = useState<keyof typeof MODELES>('deepseek')
  const [nom, poserNom] = useState<string>(MODELES.deepseek[0])
  const [adresse, poserAdresse] = useState<string>(MODELES.deepseek[1])
  const [modele, poserModele] = useState('')
  const [cle, poserCle] = useState('')
  const local = genre === 'ollama'
  const complet = nom.trim() !== '' && /^https?:\/\/\S+$/.test(adresse) && modele.trim() !== '' && (local || cle.trim() !== '')
  const connecter = (e: FormEvent): void => {
    e.preventDefault()
    if (!complet) return
    demander('ajouterService', { nom, adresse, modele, cle: local ? 'ollama' : cle.trim() }).then(() => (dire(`${nom} est connecté.`), fermer()), (x: unknown) => dire((x as Error).message))
  }
  return (
    <div className="voile">
      <form role="dialog" aria-label="Connecter une autre IA" className="verre boite" onSubmit={connecter} onKeyDown={(e) => e.key === 'Escape' && fermer()}>
        <h1>Connecter une autre IA</h1>
        <Choix nom="Service" classe="sur-carte" options={Object.entries(MODELES).map(([k, [mot]]) => [k, mot] as const)} valeur={genre} choisir={(v) => {
          const k = v as keyof typeof MODELES
          poserGenre(k)
          poserNom(k === 'autre' ? '' : MODELES[k][0])
          poserAdresse(MODELES[k][1])
        }} />
        <div className="deux">
          <label className="libelle">Nom<input type="text" className="champ" value={nom} onChange={(e) => poserNom(e.target.value)} /></label>
          <label className="libelle">Modèle<input type="text" className="champ mono" value={modele} onChange={(e) => poserModele(e.target.value)} /></label>
        </div>
        <label className="libelle">Adresse<input type="text" className="champ mono" value={adresse} onChange={(e) => poserAdresse(e.target.value)} /></label>
        {!local && <label className="libelle">Clé API<input type="password" autoComplete="off" className="champ mono" value={cle} onChange={(e) => poserCle(e.target.value)} /></label>}
        <Etat signe="queue"><span className="petit" style={{ fontWeight: 400 }}>{local ? 'Ollama tourne sur ton PC : aucune clé.' : 'La clé est chiffrée par Windows et n’est envoyée qu’à ce service.'}</span></Etat>
        <div className="fin"><button type="button" className="b" style={{ padding: '0 18px' }} onClick={fermer}>Annuler</button><button type="submit" className="b plein" disabled={!complet}>Connecter</button></div>
      </form>
    </div>
  )
}
