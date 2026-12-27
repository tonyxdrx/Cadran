---
name: "controle-qualite-agents"
description: "Use when running a multi-agent project (Novadeck, subagents): set measurable expectations before each task, check deliveries against them, ask why when not met, fix root causes."
---

# Contrôle qualité des agents

Origine : le 23/11/2026, une équipe a bâclé une recherche (2 à 5 sites au lieu de 10+, tâches validées sur la forme) et dépensé 58 $ sans que personne ne contrôle. Consigne de Tony : des contrôleurs qualité, des attendus, des vérifications, et demander pourquoi quand ce n'est pas fait.

## 1. Rôle du contrôleur qualité (CQ)
- Un agent distinct de celui qui produit ET de son chef direct, d'une autre famille de modèle si possible.
- Il ne produit pas et ne corrige pas lui-même : il mesure, vérifie, questionne et décide CONFORME / NON CONFORME.
- Il rend compte au chef ; en fin de vague, à Tony (tableau court).

## 2. Attendus AVANT le lancement
- Chaque mission contient une fiche d'attendus mesurables : livrable et fichier, quantités minimales, champs obligatoires, sources exigées, format, budget (tokens ou $), modèle imposé.
- Pas de fiche d'attendus = pas de lancement.
- Le CQ relit la fiche avant le lancement : chaque attendu doit être vérifiable par un chiffre ou une preuve.
- Avant le lancement, le CQ vérifie aussi que les outils de l'agent marchent (recherche, pages, navigateur) avec la méthode la moins chère.

## 3. Vérifier si c'est bien fait
- Contrôle rapide après la PREMIÈRE tâche de chaque agent (corriger tôt coûte moins cher).
- À chaque livraison : comparer chiffre par chiffre obtenu vs attendu.
- Revérifier sur la source : 100 % des lignes à risque (marketplaces, reconditionné, grosses remises) + au moins 20 % des autres tirées au hasard.
- Jamais de validation sur la forme seule (format, champs remplis) : la couverture et l'exactitude comptent d'abord.
- Verdict écrit : CONFORME, ou NON CONFORME avec la liste des écarts.

## 4. Demander pourquoi
Pour chaque écart, question écrite à l'agent : qu'est-ce qui manque, pourquoi, qu'est-ce qui a bloqué, qu'as-tu essayé ?
- Creuser jusqu'à la cause racine (jusqu'à 5 « pourquoi »).
- Classer la cause : OUTIL (cassé, bloqué) / CONSIGNE (floue, manquante, contradictoire) / MODÈLE (pas assez fort, mauvaise spécialité) / CONTEXTE (saturé, trop lu) / RESSOURCE (crédit, temps) / AGENT (bâclage).
- Action sur la cause, pas seulement « refais » : outil → réparer avant de relancer ; consigne → corriger le brief entre deux vagues ; modèle → changer de modèle ; contexte → session neuve, lecture allégée ; ressource → prévenir Tony ; agent → reprise ciblée.
- Ne jamais remplacer un agent par un autre qui aura le même problème.

## 5. Registre qualité (`QUALITE.md`)
Une ligne par contrôle : date | tâche | agent | modèle | attendu | obtenu | écart | pourquoi | cause | action | statut.
- Taux de conformité par agent et par modèle : il sert à attribuer les tâches suivantes.
- 2 NON CONFORMES de suite sur le même type de tâche → tâche réattribuée à un autre modèle, et le chef est prévenu.

## 6. Points de contrôle
1. Avant la vague : fiches d'attendus + outils testés.
2. Après la 1re tâche de chaque agent.
3. À chaque livraison.
4. Fin de vague : bilan conformité + couverture + coût (tableau de bord du fournisseur).
5. Avant l'intégration finale : rien n'entre dans le livrable final sans CONFORME.

## 7. Rester économe
- Le CQ lit les livrables, la fiche d'attendus et le registre, pas tout l'historique ; session neuve par contrôle.
- Contrôle par échantillon, sauf pour les lignes à risque.
- Le coût du contrôle reste petit devant le coût d'un travail à refaire.