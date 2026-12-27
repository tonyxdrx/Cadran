/** Les outils que l'app donne aux agents : noms, explications et formats (§7). Le contrôle est dans la chaîne. */
import { z } from 'zod'

const etape = z.string().min(1).max(200).describe('Code de l’étape, par exemple P9-1')
const zone = z.array(z.string().min(1).max(1000)).max(200).describe('Dossiers ou fichiers prévus, par exemple src/ecran/')
const OUTILS = {
  lire_projet: { chef: false, texte: 'Montre les phases, les étapes, leur état et qui y travaille.', entree: z.object({}) },
  chercher: { chef: false, texte: 'Cherche dans l’historique du projet : décisions, verdicts, rendus. Bien moins cher que tout relire.', entree: z.object({ mots: z.string().min(1).max(200) }) },
  lire_messages: { chef: false, texte: 'Lit tes nouveaux messages. À appeler quand TDeck t’annonce un message.', entree: z.object({}) },
  envoyer_message: {
    chef: false, texte: 'Prévient ou questionne un autre agent du projet.',
    entree: z.object({ a: z.string().min(1).max(60).describe('Son nom, par exemple @chef'), sujet: z.string().min(1).max(300), texte: z.string().min(1).max(50_000) }),
  },
  rendre_etape: {
    chef: false, texte: 'Rend ton travail quand il est fini et vérifié. L’app enregistre les fichiers et prévient la suite.',
    entree: z.object({
      resume: z.string().min(1).max(2000).describe('Ce qui a été fait, en 300 caractères au plus'),
      sans_fichier: z.string().max(300).optional().describe('Seulement si aucun fichier n’a changé : pourquoi c’est normal'),
      etape: etape.optional().describe('Réservé au chef, pour une étape de décision'),
    }),
  },
  controler_etape: {
    chef: false, texte: 'Donne ton verdict sur le travail que tu contrôles. Tu peux passer un refus en conforme si tu t’es trompé.',
    entree: z.object({
      conforme: z.boolean(),
      corrections: z.array(z.string().min(1).max(2000)).max(100).optional().describe('Pour l’auteur. Chacune dit : le fichier, ce qui ne va pas, ce qui est attendu. Conforme : simples remarques'),
      ailleurs: z.array(z.string().min(1).max(2000)).max(100).optional().describe('Ce qui se règle hors de la zone de l’auteur : le chef s’en charge, l’auteur n’y peut rien'),
    }),
  },
  creer_phase: { chef: true, texte: 'Ouvre une phase du projet.', entree: z.object({ nom: z.string().min(1).max(200).describe('Par exemple « P9 Mise en ligne »') }) },
  terminer_phase: { chef: true, texte: 'Ferme une phase dont toutes les étapes sont terminées.', entree: z.object({ phase: z.string().max(200).optional() }) },
  creer_etape: {
    chef: true, texte: 'Ajoute une étape : un morceau de travail petit et vérifiable.',
    entree: z.object({
      titre: z.string().min(1).max(200).describe('2 à 4 mots, lus d’un coup d’œil dans une petite case : « Écran Quiz ». Le détail va dans la consigne'),
      phase: z.string().max(200).optional().describe('Sinon, la phase en cours'),
      code: z.string().max(20).optional().describe('Sinon, l’app le choisit'),
      genre: z.enum(['tache', 'controle', 'decision']).optional().describe('tache : change des fichiers. controle : vérifie sans rien changer. decision : un choix à faire'),
      apres: z.array(etape).max(200).optional().describe('Étapes à terminer avant'),
      zone: zone.optional(),
    }),
  },
  modifier_etape: { chef: true, texte: 'Change le titre ou les étapes précédentes, ou retire l’étape.', entree: z.object({ etape, titre: z.string().min(1).max(200).optional(), apres: z.array(etape).max(200).optional(), retirer: z.boolean().optional() }) },
  lister_skills: {
    chef: true, texte: 'Liste les skills disponibles dans Cadran. Filtre avec recherche pour rester léger.',
    entree: z.object({ recherche: z.string().max(120).optional().describe('Mot-clé pour filtrer par nom ou rôle (ex : review, test, rea, caveman, ponytail)') }),
  },
  ouvrir_fenetre: {
    chef: true, texte: 'Confie une étape à un nouvel agent. C’est le seul moyen d’en lancer un.',
    entree: z.object({
      etape, ia: z.string().min(1).max(40).describe('IA à utiliser : voir lire_projet'),
      role: z.enum(['realisation', 'controle']).optional().describe('realisation par défaut'),
      consigne: z.string().min(1).max(50_000).describe('Tout ce que l’agent doit savoir : il ne voit pas cette conversation'),
      skills: z.array(z.string().min(1).max(100)).max(3).optional().describe('0 à 3 skills (issus de lister_skills) vraiment utiles à cet agent'),
      controle: z.object({ ia: z.string().min(1).max(40).describe('Une autre IA que l’auteur'), consigne: z.string().min(1).max(50_000).describe('Quoi vérifier, avec le même « fini quand »'), skills: z.array(z.string().min(1).max(100)).max(3).optional().describe('0 à 3 skills utiles au contrôle') }).optional().describe('Pour une réalisation : le contrôle prévu. L’app l’ouvre elle-même dès que l’étape est rendue, sans te réveiller'),
      malgre_zone: z.boolean().optional().describe('Confirme un travail en même temps qu’un autre sur les mêmes fichiers'),
    }),
  },
  fermer_fenetre: { chef: true, texte: 'Arrête un agent pour le remplacer. Son travail est gardé.', entree: z.object({ nom: z.string().min(1).max(60) }) },
  fusionner_etape: { chef: true, texte: 'Recommence une fusion qui a échoué. L’app fusionne déjà seule une étape conforme.', entree: z.object({ etape }) },
  noter_etat: { chef: true, texte: 'Garde ta note : décisions prises et raisons, règles fixées, ce qui reste à surveiller. Elle remplace la précédente. Après une longue pause, un chef neuf repart avec elle.', entree: z.object({ note: z.string().min(1).max(4000) }) },
  demander_a_tony: { chef: true, texte: 'Pose une question à l’utilisateur, avec deux ou trois choix.', entree: z.object({ question: z.string().min(1).max(5000), choix: z.array(z.string().min(1).max(100)).min(2).max(3), etape: etape.optional() }) },
} as const satisfies Record<string, { chef: boolean; texte: string; entree: z.ZodObject }>

export type NomOutil = keyof typeof OUTILS

/** Un agent ne voit que ce qui le concerne : moins de texte à relire, moins d'erreurs. */
export function outilsPour(role: 'chef' | 'realisation' | 'controle'): { name: string; description: string; inputSchema: unknown }[] {
  return Object.entries(OUTILS)
    .filter(([nom, o]) => (role === 'chef' ? nom !== 'controler_etape' : !o.chef && !(role === 'controle' && nom === 'rendre_etape') && !(role === 'realisation' && nom === 'controler_etape')))
    .map(([name, o]) => {
      const { $schema: _, ...inputSchema } = z.toJSONSchema(o.entree, { io: 'input' }) as Record<string, unknown>
      return { name, description: o.texte, inputSchema }
    })
}

/** Vérifie les arguments. Rend un texte clair pour l'agent s'ils sont faux. */
export function verifierArguments(nom: string, brut: unknown): { a: Record<string, unknown> } | { faute: string } {
  if (!Object.hasOwn(OUTILS, nom)) return { faute: `outil inconnu : ${nom}` }
  const r = OUTILS[nom as NomOutil].entree.safeParse(brut ?? {})
  return r.success ? { a: r.data as Record<string, unknown> } : { faute: z.prettifyError(r.error) }
}
