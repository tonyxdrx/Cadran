---
name: "gestion-projet-economie-credits"
description: "Use before and during any multi-agent project (Novadeck, Ollama, subagents) to plan, route models and cap token/credit spending."
---

# Gestion de projet et économie de crédits

Origine : en novembre 2026, une équipe Novadeck a dépensé ~58 $ sur Ollama Cloud pour de la recherche de prix. Cause : des ouvriers sur kimi-k2.7-code (modèle de code) qui renvoyaient ~200 000 tokens de contexte à chaque appel, pour quelques dizaines de tokens de réponse, 2 000 fois. Ne jamais recommencer.

## 1. Avant de lancer quoi que ce soit
- Demander à Tony un budget maximum en $ pour le projet (et par phase). Sans budget validé : on ne lance pas.
- Estimer le coût : nombre de tâches × appels par tâche × taille de contexte × prix du modèle (prix vérifié sur la page du fournisseur). Annoncer l'estimation à Tony en une ligne.
- Se demander d'abord : est-ce que je peux le faire moi-même dans le chat, sans coût fournisseur ? Si oui, le faire.
- Pilote obligatoire : une seule petite tâche (ex. 1 catégorie, 3 produits), puis relever le coût réel sur le tableau de bord avant d'étendre.

## 2. Bon modèle pour la bonne tâche
- Recherche, lecture de pages, extraction de prix, résumés : modèle léger / flash (ex. glm-flash). JAMAIS un modèle de code.
- Code (page, scripts) : modèle de code, uniquement pour le code.
- Modèle plus fort seulement après un échec réel, et pour cette tâche seulement.
- Écrire le nom exact du modèle dans chaque mission (pas seulement « flash par défaut »), et vérifier le réglage des profils avant de lancer.
- Dans une boucle d'agent, presque tout le coût est de l'ENTRÉE EN CACHE (l'historique renvoyé à chaque appel d'outil). Choisir le modèle d'abord sur son prix « cached input » (ollama.com/pricing, à revérifier) : en nov. 2026, kimi-k2.7-code 0,19 $/M contre glm-5.3-flash 0,03, minimax-m3.1-flash 0,015, mimo-v2.6-flash 0,0028 (jusqu'à ~60× moins cher).
- Repères de spécialité (nov. 2026, à revérifier) : minimax-m3.1-flash fiable en appels d'outils (pages, extraction) ; mimo-v2.6-flash le moins cher ; glm-5.3-flash bon en lecture et jugement ; mimo-v2.6-pro pour un cas difficile (lent) ; kimi-k2.7-code réservé au code après échec d'un modèle moins cher. Profils DeepSeek exclus par Tony.
- Répartir les agents entre fournisseurs (Claude, Codex, Antigravity, Ollama) : Ollama Pro n'exécute que 3 requêtes en même temps, les suivantes attendent en file.

## 3. Hygiène du contexte (le vrai poste de coût)
- Une session neuve par tâche. Pas de longue conversation par ouvrier.
- Les résultats vont dans des fichiers (recherche/<sujet>.md), pas dans l'historique. L'agent relit seulement ce qu'il lui faut.
- Ne jamais coller une page web entière : extraire seulement les champs utiles (prix, vendeur, stock, lien, date).
- Comptes rendus de 10 lignes maximum ; messages entre agents courts (Caveman).
- Plafond de contexte par ouvrier (ex. 32-64K) ; au-delà : il écrit son état dans un fichier et s'arrête.
- Missions courtes et ciblées (une catégorie, une tâche), pas « tout faire ».
- Navigateur (Playwright MCP) : JAMAIS de `browser_snapshot` d'une page entière (une page Amazon = ~590 Ko, ~150 000 tokens). Lancer Playwright avec `--snapshot-mode=none` et `--isolated` ; lire le JSON-LD ou un sélecteur précis avec `browser_evaluate` ; `browser_find` pour un texte ; `browser_snapshot` seulement avec `target` ou `depth`.
- Gros fichiers partagés : découper (une section par produit) et ne lire que sa section. Lecture allégée des ouvriers : règles communes + mission + section de leur produit + 20 dernières lignes du journal.
- Claude Code (aussi quand il tourne sur Ollama) : dans `.claude/settings.json` > `env` : `MAX_MCP_OUTPUT_TOKENS` (ex. 10000, défaut 25000), `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (ex. 50), `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false` ; via un autre fournisseur, `CLAUDE_CODE_MAX_CONTEXT_TOKENS` pour donner la vraie taille de contexte. Préférer une session neuve (`/clear`, gratuit) à la compaction (une grosse requête).

## 4. Parallélisme
- Tony veut garder beaucoup d'agents en parallèle : NE PAS réduire le nombre d'agents pour économiser. Le coût vient de la taille du contexte et du mauvais modèle, pas du nombre d'agents (référence : tout le développement de Novadeck, avec beaucoup d'agents, a coûté ~2 $ d'Ollama).
- Chaque agent parallèle respecte les règles des §2 et §3 ; c'est ça qui garde le coût bas.
- La rigueur passe avant l'économie de passes : 2 modèles par tâche de recherche (skill `rigueur-recherche-multi-modeles`), mais sur les modèles les moins chers, et contrôle qualité par échantillon (skill `controle-qualite-agents`).

## 5. Surveillance
- Tableau de bord Ollama : https://ollama.com/settings (onglet Usage). Le regarder après le pilote, à chaque fin de phase, et si une phase dure plus d'une heure.
- Signaux d'alarme → arrêt immédiat et message à Tony :
  - entrée/sortie > 100:1 sur la plupart des requêtes ;
  - requêtes > 100 000 tokens d'entrée ;
  - plusieurs requêtes par minute sur la même clé pendant longtemps ;
  - 50 % du budget atteint avant 50 % du travail.
- Activer l'alerte e-mail « close to my usage limits » si le fournisseur la propose.
- Une clé API Ollama par rôle (prix, specs, page) pour voir dans l'onglet Keys qui dépense quoi.
- Tarif heures creuses Ollama (certains modèles seulement, hors 12h-18h UTC en semaine et tout le week-end) : y placer les gros lots si le modèle choisi en a un.
- Plan Pro de Tony : 60 $ de crédits inclus par mois (renouvellement le 17), puis crédits achetés seulement. Crédits épuisés = ouvriers Ollama arrêtés : le dire à Tony avant de compter sur eux.
- Règle d'arrêt dans le brief : à 80 % du budget, tout le monde termine sa tâche, note son état et s'arrête.

## 6. Compte rendu
- Chaque compte rendu de phase donne : coût de la phase, coût cumulé, budget restant, modèle utilisé.
- Si un dépassement arrive, le dire tout de suite, sans minimiser, avec la cause et la correction.

## 7. Leçons du 23/11/2026 (58 $ perdus en une soirée, travail incomplet)
Chaîne de causes : recherche web vide et pages refusées chez les ouvriers → repli sur le navigateur en pages entières → ~18 ouvriers ouverts et remplacés sans réparer l'outil, chacun relisant ~77 Ko de règles → bascule sur un modèle de code cher à cause d'un échec d'outil → aucun objectif chiffré → aucune surveillance du coût. À appliquer :
- Tester les outils de CHAQUE profil avant de lancer (recherche web, lecture de page, navigateur) et noter la méthode la moins chère qui marche.
- Un outil cassé se répare ; ne jamais remplacer l'agent par un autre qui aura le même problème.
- Ne pas changer de modèle après un échec sans avoir identifié la cause (outil ? consigne ? modèle ?).
- Recherche web confiée seulement aux agents dont la recherche marche ; les autres reçoivent des URL.
- Brief figé pendant une vague ; corrections regroupées entre deux vagues.
- Objectifs chiffrés dans chaque mission (sinon les agents s'arrêtent tôt) et contrôle qualité (skill `controle-qualite-agents`).
- Coût relevé après les 3 premières tâches de chaque vague.