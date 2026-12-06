# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Joueur de League of Legends classé, sur EUW, qui draft en solo/duo et veut décider vite et bien pendant la champ select. Il connaît le jeu et les champions, mais ne veut ni mémoriser la méta ni perdre du temps à comparer des stats. Il utilise DraftPick sur son PC Windows, avec le client League ouvert, souvent sur un second écran ou dans une fenêtre à côté du client.

## Product Purpose

DraftPick lit la champ select en local via le LCU (lecture seule), devine les rôles adverses, puis classe les picks et bans selon le rôle du joueur, les deux compositions, la méta du palier et les matchups. Le succès : en quelques secondes, le joueur sait quoi picker, pourquoi, et ce qu'il doit craindre ; il garde toujours la décision finale.

## Positioning

Un assistant de draft local, sans clé Riot ni overlay, qui combine des stats Lolalytics par palier, une lecture explainable de la composition et une inférence évolutive des rôles adverses — plutôt qu'un simple tier list ou un overlay d'automatisation.

## Operating Context

- Windows 10/11, client League of Legends ouvert, champ select normale ou classée.
- Application desktop Tauri + WebView2, avec un serveur Node local sur `127.0.0.1:4711`.
- Lecture seule du LCU : aucun pick/ban automatisé, aucune injection.
- EUW pour l'instant ; les données Lolalytics sont globales, sans filtre régional.
- Le rang solo/duo est lu via le LCU ; non classé ou indisponible → repli Émeraude+.
- Mise à jour des stats par détection de patch + action de rafraîchissement ; mise à jour de l'app par vérification des releases GitHub, téléchargement vérifié et lancement de l'installeur d'upgrade en place.
- Pas d'overlay ni de fenêtre always-on-top : une fenêtre classique, sans forçage au premier plan.

## Capabilities and Constraints

- Recommandations de picks pour le rôle assigné ou choisi manuellement en blind pick.
- Inférence évolutive des rôles ennemis à partir des champions et de leurs distributions de lanes, avec ajustement manuel par l'utilisateur.
- La maîtrise ne doit **pas** influencer le classement des picks (biaisé) ; elle ne fait pas partie du score de pick.
- Scores composites explainables (méta, matchup, composition) et raisons lisibles ; les probabilités de victoire affichées sont des estimations heuristiques, jamais des prédictions.
- Liste complète des picks du rôle avec recherche et comparaison.
- Bans personnalisés contre la pré-sélection, sans proposer le pré-pick du joueur.
- Interface DPM-like demandée explicitement : barre compacte, équipes en portraits, barre de probabilité, radar de composition, cartes de picks en bas.
- Mise à jour app : vérification de version + téléchargement vérifié + lancement de l'installeur (upgrade en place, sans désinstallation manuelle) ; pas d'auto-installation silencieuse dans cette version.
- HORS PÉRIMÈTRE confirmé : overlay, always-on-top, historique personnel via API Riot, stats par région, matchups par palier (baseline Émeraude+), automatisation pick/ban.

## Brand Commitments

- Nom : **DraftPick**.
- Losange doré sur fond sombre comme marque/icône, déjà utilisé par l'app et l'installeur.
- Référence visuelle demandée : très proche de DPM, avec la même densité de dashboard de draft ; ne pas copier ses assets.
- Ton : direct, technique, sans hype ; le joueur reste aux commandes.

## Evidence on Hand

- Application fonctionnelle : `public/`, `server.mjs`, `src/`, `data/meta.json`, `src-tauri/`.
- Capture réelle de l'interface et de la fenêtre desktop : `docs/screenshot.png`, `docs/tauri-window.png`.
- 25 tests moteur/démo/rang/patch.
- Site public et releases : <https://github.com/Luriot/draftpick>.
- Aucun témoignage, benchmark de gain de winrate ou promesse de performance à inventer.

## Product Principles

1. **Décider en quelques secondes** : la hiérarchie sert le pick et le ban, pas la contemplation de données.
2. **Explainable, pas magique** : chaque score se décompose, chaque incertitude (rôle adverse, probabilité) se voit.
3. **Le joueur contrôle** : suggestion, ajustement manuel, aucune action automatique dans le client.
4. **Local et lisible** : lecture seule, données transparentes, pas de collecte inutile.
5. **À jour sans mentir** : distinguer clairement données de patch et version de l'application.

## Accessibility & Inclusion

Interface web desktop : navigation clavier, focus visible, contrastes ≥ 4.5:1 pour le texte, contrôles nommés, pas d'information portée par la couleur seule.
