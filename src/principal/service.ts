/**
 * Répond aux demandes de l'écran et lui annonce ce qui change. C'est la seule porte entre les deux :
 * tout ce qui arrive est vérifié ici, et rien de ce fichier ne dépend d'Electron.
 */
import type { Accord } from '../adaptateurs/commande.ts'
import { DEMANDES, type Annonces, type Arguments, type EtatIa, type NomDemande, type Reglages, type Reponse, type Situation } from '../partage/contrat.ts'
import type { Application } from './application.ts'
import { Depot } from './git.ts'

const JOUR = 86_400_000
const DEFAUT: Reglages = { accord: 'important', apparence: 'clair', verre: 'normal', terminal: 'normal', alerte: 'oui', preference: '' }
const PERMIS: { [K in keyof Reglages]?: readonly string[] } = {
  accord: ['toujours', 'important', 'jamais'], apparence: ['clair', 'sombre'], verre: ['discret', 'normal', 'fort'], terminal: ['petit', 'normal', 'grand'], alerte: ['oui', 'non'],
}

export interface OptionsService {
  readonly app: Application
  readonly annoncer: <N extends keyof Annonces>(nom: N, valeur: Annonces[N]) => void
  readonly choisirDossier: () => Promise<string | null>
  readonly voirDossier: (dossier: string) => void
  /** Demande à l'utilisateur où ranger ce texte, puis l'écrit. Faux s'il annule. */
  readonly enregistrer: (nom: string, texte: string) => Promise<boolean>
  /** Ouvre l'outil seul dans une fenêtre Windows, pour une connexion ou une approbation. */
  readonly ouvrirOutil: (outil: 'claude' | 'codex' | 'antigravity') => void
}

export class Service {
  readonly #o: OptionsService
  readonly #app: Application
  /** Terminal montré à l'écran : seul son texte y est envoyé. */
  #regarde: string | null = null
  #prevu: ReturnType<typeof setTimeout> | null = null

  constructor(o: OptionsService) {
    this.#o = o
    this.#app = o.app
  }

  /** Lève une erreur lisible si la demande est inconnue ou mal faite. */
  async traiter(nom: string, brut: unknown): Promise<unknown> {
    if (!Object.hasOwn(DEMANDES, nom)) throw new Error(`Demande inconnue : ${nom}`)
    const lu = DEMANDES[nom as NomDemande].safeParse(brut)
    if (!lu.success) throw new Error(`Demande « ${nom} » mal formée`)
    return await (this.#gestes[nom as NomDemande] as (a: unknown) => unknown)(lu.data)
  }

  /** Quelque chose a bougé hors de l'historique : réglage, quota, file d'attente. Regroupé, l'écran n'a pas à clignoter. */
  changement(delai = 60): void {
    this.#prevu ??= setTimeout(() => {
      this.#prevu = null
      // L'app se ferme : l'historique ne répond plus, et l'écran part avec elle.
      if (this.#app.seFerme) return
      this.#o.annoncer('situation', this.situation())
    }, delai)
  }

  texte(fenetreId: string, texte: string, numero: number): void {
    if (fenetreId === this.#regarde) this.#o.annoncer('texte', { fenetreId, texte, numero })
  }

  fermer(): void {
    if (this.#prevu !== null) clearTimeout(this.#prevu)
  }

  reglages(): Reglages {
    const j = this.#app.journal
    const un = <K extends keyof Reglages>(cle: K): Reglages[K] => {
      const v = j.reglage(cle)
      return (v !== undefined && PERMIS[cle]?.includes(v) !== false ? v : DEFAUT[cle]) as Reglages[K]
    }
    return { accord: this.#app.accord, apparence: un('apparence'), verre: un('verre'), terminal: un('terminal'), alerte: un('alerte'), preference: un('preference') }
  }

  situation(): Situation {
    const app = this.#app
    const eteintes = app.iasEteintes
    const ias = app.ias.map((i): EtatIa => {
      const releve = app.quotas.get(i.id)
      return { id: i.id, nom: i.nom, outil: i.outil, service: i.service !== undefined, installe: app.trouver(i.outil) !== null, active: !eteintes.has(i.id), jauges: releve?.jauges ?? [], releve: releve?.a ?? null }
    })
    return {
      projets: [...app.chaines.keys()], reglages: this.reglages(), ias, enAttente: app.agents.enAttente, brouillons: app.agents.brouillons, activites: app.agents.activites, avertissements: app.avertissements, vus: [...app.chaines.keys()].flatMap((id) => {
        const v = app.journal.reglage(`vu:${id}`)
        return v === undefined ? [] : [[id, ...(JSON.parse(v) as [number, number])] as const]
      }), codexAttend: !app.codexApprouve,
    }
  }

  readonly #gestes: { [N in NomDemande]: (a: Arguments<N>) => Reponse<N> | Promise<Reponse<N>> } = {
    demarrage: () => this.situation(),
    lireProjet: ({ projetId }) => this.#app.journal.lire(projetId),
    choisirDossier: async () => {
      const dossier = await this.#o.choisirDossier()
      if (dossier === null) return null
      const x = await Depot.examiner(dossier)
      return { dossier, examen: 'refus' in x ? x.refus : 'ok' }
    },
    ajouterProjet: async ({ consigne, ...o }) => {
      const r = await this.#app.ajouterProjet(o)
      if ('projetId' in r) {
        if (consigne?.trim()) this.#app.chaine(r.projetId).donnerConsigne(consigne.trim(), o.chef)
        this.changement()
      }
      return r
    },
    retirerProjet: async ({ projetId }) => {
      await this.#app.retirerProjet(projetId)
      this.changement(0)
    },
    noterVisite: ({ projetId, seq }) => {
      if (this.#app.chaines.has(projetId)) this.#app.journal.regler(`vu:${projetId}`, JSON.stringify([seq, Date.now()]))
    },
    exporter: ({ nom, texte }) => this.#o.enregistrer(nom, texte),
    donnerConsigne: ({ projetId, texte, ia }) => this.#app.chaine(projetId).donnerConsigne(texte, ia),
    repondre: ({ projetId, demandeId, choix }) => this.#app.chaine(projetId).repondre(demandeId, choix),
    laisserAuTerminal: ({ projetId, demandeId }) => this.#app.chaine(projetId).laisserAuTerminal(demandeId),
    ajouterEtape: ({ projetId, ...o }) => this.#app.chaine(projetId).ajouterEtape(o),
    renommerEtape: ({ projetId, etapeId, titre }) => this.#app.chaine(projetId).renommerEtape(etapeId, titre),
    confierEtape: ({ projetId, etapeId, ia }) => this.#app.chaine(projetId).confierEtape(etapeId, ia),
    retirerEtape: ({ projetId, etapeId }) => this.#app.chaine(projetId).retirerEtape(etapeId),
    annulerFusion: async ({ projetId, etapeId }) => {
      const refus = await this.#app.chaine(projetId).annulerFusion(etapeId)
      if (refus !== null) throw new Error(refus)
    },
    voirChangements: ({ projetId, etapeId }) => this.#app.chaine(projetId).changements(etapeId),
    reprendreFenetre: ({ projetId, fenetreId }) => this.#app.chaine(projetId).reprendreFenetre(fenetreId),
    reveillerFenetre: ({ projetId, fenetreId }) => this.#app.chaine(projetId).reveillerFenetre(fenetreId),
    remplacerFenetre: async ({ projetId, fenetreId }) => {
      const refus = await this.#app.chaine(projetId).remplacerFenetre(fenetreId)
      if (refus !== null) throw new Error(refus)
    },
    voirDossier: ({ projetId, etapeId }) => {
      const { projet, fenetres } = this.#app.chaine(projetId).etat
      const f = [...fenetres.values()].filter((x) => x.etapeId === etapeId && x.role === 'realisation').sort((a, b) => b.seq - a.seq)[0]
      this.#o.voirDossier((etapeId === null ? undefined : f?.dossier) ?? projet!.dossier)
    },
    lireTerminal: async ({ fenetreId }) => {
      this.#regarde = fenetreId
      return this.#app.agents.image(fenetreId)
    },
    taper: ({ fenetreId, touches }) => void this.#app.agents.taper(fenetreId, touches),
    envoyer: ({ projetId, fenetreId, texte }) => this.#app.chaine(projetId).ecrireA(fenetreId, texte),
    redimensionner: ({ fenetreId, colonnes, lignes }) => this.#app.agents.redimensionner(fenetreId, colonnes, lignes),
    lancerQuandMeme: () => this.#app.agents.lancerQuandMeme(),
    regler: ({ cle, valeur }) => {
      const permis = PERMIS[cle as keyof Reglages]
      if (permis !== undefined && !permis.includes(valeur)) throw new Error(`Réglage « ${cle} » : valeur inconnue`)
      if (cle === 'accord') this.#app.reglerAccord(valeur as Accord)
      else this.#app.journal.regler(cle, valeur)
      this.changement()
    },
    ajouterService: (o) => {
      this.#app.ajouterService(o)
      this.changement()
    },
    retirerService: ({ id }) => {
      this.#app.retirerService(id)
      this.changement()
    },
    ouvrirOutil: ({ outil }) => this.#o.ouvrirOutil(outil),
    releverQuotas: () => this.#app.releverQuotas(),
    jetons: () => {
      const { journal, chaines, ias, quotas } = this.#app
      const maintenant = Date.now()
      return {
        projets: [...chaines.keys()].map((projetId) => ({ projetId, ...journal.jetons(projetId, maintenant - 7 * JOUR) })),
        ias: ias.map((i) => {
          const depuis = (fenetre: '5h' | 'semaine', duree: number): number => {
            const jusqua = quotas.get(i.id)?.jauges.find((j) => j.fenetre === fenetre)?.jusqua ?? null
            // Remise à zéro passée : on compte depuis elle.
            return jusqua === null ? maintenant - duree : jusqua > maintenant ? jusqua - duree : Math.max(jusqua, maintenant - duree)
          }
          return { ia: i.id, '5h': journal.jetonsIa(i.id, depuis('5h', 5 * 3_600_000)), semaine: journal.jetonsIa(i.id, depuis('semaine', 7 * JOUR)) }
        }),
      }
    },
  }
}
