# Design

## Direction

**DraftPick — command deck de draft.** Une interface Operate dense mais calme, pour un joueur qui doit lire deux compositions et choisir en quelques secondes. Référence explicite : la densité et la hiérarchie de DPM ; identité, assets et langage de données propres à DraftPick.

## World

Fond graphite presque noir, bleu et rouge uniquement pour les équipes, or discret pour la marque et la sélection. Les splashs de champions sont des plaques structurelles, pas des vignettes décoratives. La barre compacte porte la marque et les outils ; le centre porte l’estimation de composition, le radar et le détail ; la shelf du bas est la surface de décision.

## Tokens

```css
--bg: #05080d;
--bg-soft: #080d14;
--rail: #080d15;
--panel: #0c131d;
--line: rgba(157, 178, 205, 0.12);
--text: #e9eff7;
--muted: #9aa8b9;
--dim: #7f8da0;
--gold: #c8aa6e;
--gold-bright: #ead6a4;
--blue: #5aa7ff;
--red: #ff6b6b;
--green: #58d68d;
--amber: #f2b45c;
```

- Display : Bahnschrift, 500/600.
- UI : Segoe UI.
- Échelle : 7–8 px pour les annotations de données, 9–11 px pour les libellés fonctionnels, 13 px pour le corps, 17–20 px pour les titres de section, 22–28 px pour les chiffres et le timer.
- Espacement : base 4 px ; 5–10 px intra-composant, 10–14 px entre zones.
- Rayons : 4–6 px. Bordures 1 px. Pas de halo coloré.

## Layout

- `.shell` : workspace plein écran avec barre compacte en haut.
- `.topboard` : deux équipes en cartes de 5 + carte d’estimation au centre.
- `.analysisboard` : radar 206 px, détail du pick en 1fr, lecture des compos 278 px.
- `.shelf` : 8 cartes de picks qui remplissent la hauteur restante.
- La fenêtre cible est 1200×720. Pendant la draft, le mode focus masque la topbar, le footer et les contrôles non essentiels ; l’en-tête du draft garde titre, phase, timer et contrôles de démo.

## Components

- **Topbar** : marque, version, Données (patch + refresh), Releases, Démo, patch, compte et rang.
- **Carte de champion d’équipe** : splash, rôle, tier, nom, WR ; pour l’adversaire, un sélecteur de rôle estimé (Auto / rôle forcé) et un indicateur de source.
- **Carte d’estimation** : bleu/rouge, pourcentage, barre, mention « heuristique » ; 50/50 tant que l’échantillon est incomplet.
- **Radar** : 5 axes (frontline, engage, dégâts, utilité, mobilité), deux polygones, légende.
- **Détail du pick** : portrait, nom, rôle/tier/WR, efficacité /100, raisons, composantes méta/matchup/équipe. Pas de maîtrise.
- **Shelf** : cartes de 8 picks, efficacité, pré-sélection, onglets Picks/Bans, bouton Tous, comparaison après verrouillage.
- **Full list** : modale de recherche, rang, pré-sélection, score, clic pour comparer.
- **États** : attente, préparation, bans, picks, finalisation, pick verrouillé, off-meta/vide, mise à jour de données, mise à jour d’app, erreur serveur.

## Interaction

- Les rôles adverses se précisent à chaque champion verrouillé ; un override manuel est prioritaire et se répercute sur le matchup, les bans et la win estimate.
- Cliquer une carte de pick met à jour le détail sans quitter le deck ; après verrouillage, la shelf reste une surface de comparaison.
- Les changements de phase ouvrent automatiquement Bans ou Picks.
- La mise à jour des stats est signalée par l’entrée Données et ne bloque pas l’ancien snapshot.

## Motion

Un seul moment animé : le balayage du radar sur l’écran d’attente. Les transitions de cartes restent bornées à `border-color` et `translateY(-1px)`. Respect de `prefers-reduced-motion`.

## Assets and provenance

- Losange DraftPick : SVG `public/favicon.svg`, repris dans l’icône de l’app et de l’installeur.
- Splashs et icônes de champions : Data Dragon / CommunityDragon / LCU, jamais embarqués comme assets de marque.
- Aucune police externe téléchargée ; polices système Windows.
- Référence DPM utilisée uniquement pour la composition ; aucun asset DPM n’est copié.

## Accessibility

Contrastes cibles AA sur le texte fonctionnel, focus visible, selects nommés, boutons avec intitulé d’action, informations de rôle non portées par la seule couleur, navigation clavier dans la modale.
