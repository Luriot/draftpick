# DraftPick

[![CI](https://github.com/Luriot/draftpick/actions/workflows/ci.yml/badge.svg)](https://github.com/Luriot/draftpick/actions/workflows/ci.yml)

Assistant de draft **League of Legends** qui tourne en local : il lit la sélection
de champions depuis le client (API locale LCU, **en lecture seule**) et classe les
meilleurs picks pour votre rôle à partir des deux compos, de la méta de votre
palier et des rôles adverses devinés.

Pas de clé Riot, pas de dépendance npm, pas d'automatisation de pick/ban.

![Aperçu de DraftPick](docs/screenshot.png)

## Télécharger

Les installeurs Windows sont publiés dans les
[Releases GitHub](https://github.com/Luriot/draftpick/releases). Seul
l'installeur est distribué : l'exécutable portable se construit depuis le dépôt
avec `npm run app:build`.

Prérequis : **Node.js 20+** et WebView2. L'installeur n'est pas signé :
SmartScreen peut afficher « Éditeur inconnu » (voir la section desktop).

## Lancer

Prérequis : Node.js ≥ 20 et le client League of Legends installé.

```bash
npm start
```

Puis ouvrir <http://127.0.0.1:4711>. L'outil attend en arrière-plan qu'une
champ select démarre, puis se remplit tout seul.

```bash
npm start -- --open            # ouvre le navigateur
npm start -- --port 4800       # autre port
npm start -- --tier gold       # force le palier de stats (dépannage)
npm start -- --lockfile "D:\\Riot Games\\League of Legends\\lockfile"
```

Sous Windows, on peut aussi double-cliquer `start.bat`.

### Application de bureau (Tauri + WebView2)

Le dépôt contient une coque desktop **Tauri 2** qui affiche la même interface dans
une fenêtre Windows classique. Pas d’Electron, pas de navigateur embarqué : Tauri
utilise **WebView2**, déjà présent sur Windows 10/11.

```bash
npm run app:dev     # développement (Rust + WebView2)
npm run app:build   # exécutable portable : src-tauri/target/release/draftpick.exe
npm run app:bundle  # installateur NSIS + ressources
```

- Au lancement, l’app démarre **son propre** serveur Node sur un port loopback
  aléatoire et attend un **handshake à nonce** avant d’ouvrir la fenêtre. Elle ne
  réutilise plus un listener déjà présent sur `4711`. L’API de cette instance
  exige le jeton de lancement ; le serveur est arrêté à la fermeture.
- **Fenêtre normale**, décorée, sans always-on-top ni forçage au premier plan ;
  ce n’est pas un overlay.
- Node.js doit être installé et accessible (`DRAFTPICK_NODE` permet de pointer
  `node.exe`). Journal du serveur : `%TEMP%\draftpick-server.log`.
- Le serveur navigateur (`npm start`) reste sur `127.0.0.1:4711` et applique un
  contrôle Host/Origin, l’interdiction du framing et des en-têtes de sécurité ;
  il n’expose pas de jeton Tauri.
- Pour construire l’app : Rust stable + Visual Studio Build Tools (C++). WebView2
  est requis à l’exécution.
- L’exécutable lancé depuis le dépôt utilise les fichiers du projet ; la version
  `app:bundle` embarque `server.mjs`, `src/`, `data/`, `public/`, `scripts/` et
  `package.json` en ressources.

**Empreinte mesurée sur ce poste** : exécutable 8,9 Mo, installeur NSIS 2,5 Mo.
L’app fait ~25 Mo, le serveur Node ~90 Mo, et les processus WebView2 ~300 Mo.
Tauri économise surtout le disque par rapport à Electron (pas de Chromium
embarqué) ; la RAM reste celle de WebView2 + Node. Pour descendre vraiment, il
faudrait réécrire l’interface en natif.

## Ce que l'interface affiche

- **Deck de draft DPM-like** : en attente, une barre compacte en haut ; pendant
  la draft, un mode focus masque la barre, le footer et le surplus de contrôles.
  Deux équipes en portraits, estimation de composition, radar et shelf en bas.
- **Votre équipe / l'équipe adverse** : rôles, picks, hovers, bans. Les rôles
  adverses sont **devinés** à partir des distributions de lanes, recalculés à
  chaque nouveau pick, et **ajustables à la main** par le sélecteur sous le
  portrait (Auto ou rôle forcé). L'équipe adverse garde les colonnes
  top → jgl → mid → bot → sup, même quand l'inférence est encore partielle.
- **Recommandations** : 8 picks du rôle avec leur **impact estimé en %** et, au clic,
  les raisons et le détail **méta / matchup / équipe**. La **maîtrise ne pèse
  plus dans le classement**.
- **Tous les picks** : le bouton `Tous (N)` ouvre la liste complète avec
  recherche et comparaison.
- **Filtre méta** : par défaut, seuls les picks réellement joués dans leur rôle
  (part de lane ≥ 30 %) sont proposés ; cocher **Off-meta** réintègre les picks
  atypiques.
- **Mode focus** : pendant la draft, le chrome de navigation et le footer
  disparaissent. Les contrôles de démo (Rejouer/Quitter) passent dans l’en-tête
  du draft ; les indications génériques sont masquées hors de ton tour.
- **Pré-sélection** : le hover du client est évalué séparément (rang et
  impact estimé) ; après verrouillage, la shelf est masquée pour laisser ton
  pick au centre.
- L’impact est une **variation estimée de winrate** vs un pick neutre, pas un winrate garanti. Le winrate de
  lane reste affiché séparément.
- **Barre de win** : une estimation heuristique de composition (WR de lane +
  équilibre de compo), clairement étiquetée « estimation », pas une prédiction.
- **Radar** : frontline, engage, dégâts, utilité et mobilité des deux compos.
- **Bans** : cibles prioritaires quand l'adversaire a encore des rôles ouverts.
- **Démo** : une simulation complète de champ select — préparation, bans
  simultanés, 10 picks dans l’ordre, finalisation — avec de vraies stats et le
  même moteur. La simulation dure environ 1 min 15, affiche sa progression
  (`Démo mm:ss`) et propose **Rejouer**. Le joueur local pré-sélectionne Vex,
  ce qui montre l’évaluation de pré-sélection en direct. La démo simule un
  compte **Or II** et utilise donc les stats Or. Accessible via `Démo` ou
  `?demo=1` (aucun draft réel nécessaire).
- **Fraîcheur des stats** : l’entrée `Données` de la barre signale un patch décalé
  et permet de reconstruire les données en un clic ; le serveur recharge ensuite
  le fichier sans redémarrage.
- **Mise à jour de l’app** : vérification des releases GitHub au démarrage et
  toutes les heures. Si une version plus récente existe, l’entrée `Installer`
  télécharge l’installeur officiel, vérifie son SHA-256 et le lance. L’installeur
  met à niveau en place : **pas besoin de désinstaller l’ancienne version**. Le
  flux reste interactif (l’installeur doit être suivi) ; pas d’installation
  silencieuse. Le SHA-256 provient de la même release et ne remplace pas une
  signature de l’éditeur ; l’installeur reste non signé.
- **Rôle manuel** : en blind pick / sans rôle assigné, un sélecteur apparaît
  pour choisir la lane à évaluer ; les recommandations et les bans s’y adaptent.

## Données

Le fichier `data/meta.json` est un **snapshot** livré avec le projet : patch
16.23, 173 champions, stats de lane **par palier** (Fer → Challenger) et
~20 000 matchups (échantillons ≥ 75 games).

Le serveur lit ton **rang solo/duo** via le LCU et sélectionne le palier
correspondant pour les winrates/pick/ban/tier **et les deltas de matchup**.
Les packs de matchups **Or** et **Platine** sont livrés avec le snapshot ; les
autres paliers sont construits à la demande dans `data/rank-matchups/` dès que
le joueur est détecté, pendant l’attente. Tant qu’un pack n’est pas prêt, le
pied de page indique le fallback **Émeraude+**. Non classé ou rang indisponible
→ repli sur **Émeraude+**.

Si le rang n'est pas détecté alors que tu es classé, force le palier :
`npm start -- --tier gold` (valeurs : `iron`, `bronze`, `silver`, `gold`,
`platinum`, `emerald`, `diamond`, `master`, `grandmaster`, `challenger`,
`emerald_plus`).

Sources, toutes sans clé :

| Source | Usage |
| --- | --- |
| Riot Data Dragon | noms, tags, images, icônes de secours |
| CommunityDragon | classes, type de dégâts, profil de jeu |
| Lolalytics | tier lists et matchups par lane et par palier |
| LCU (client local) | draft, rang solo, possessions, icônes |

Pour rafraîchir le snapshot :

```bash
npm run build-data          # utilise le cache .cache/
npm run build-data -- --fresh  # refait aussi les tier lists/counters Lolalytics
```

Le script refait les requêtes manquantes (cache dans `.cache/`), récupère les
11 paliers de stats et réécrit `data/meta.json` (~1,5 Mo). Il faut Internet.
Les sites de stats peuvent changer leur format : le script échoue proprement et
conserve les anciennes données.

L’entrée **Données** de la barre lance ce script, puis recharge les données à chaud.
La détection compare le patch du snapshot au patch du client (ou au dernier
patch Data Dragon si le client est fermé). Pendant la mise à jour, l’ancien
snapshot reste utilisé ; en cas d’échec, il est conservé. Le système ne lance
pas de rebuild automatiquement sans action : le patch est signalé, le clic
déclenche la mise à jour.

### Faut-il une API Riot ?

**Non.** L'API Riot développeur ne connaît pas l'état d'une champ select : elle
sert aux statistiques a posteriori et demande une clé, un compte vérifié et des
quotas. Pour un assistant de draft en direct, la bonne source est locale : le
client expose une API HTTP (LCU) sur `127.0.0.1` avec le lockfile. Les images et
les données de champions viennent de Data Dragon / CommunityDragon, sans clé.

Une clé Riot serait utile plus tard pour :

- analyser votre historique de parties et vos winrates par champion ;
- construire des recommandations vraiment personnelles à partir de votre historique ;
- remplacer le snapshot Lolalytics par vos propres données agrégées.

Ce n'est pas nécessaire pour la version actuelle.

## Fair-play, vie privée, risque de ban

- **Lecture seule** : uniquement des `GET` sur le LCU. Aucun pick/ban automatisé,
  aucune lecture mémoire, aucune injection dans le client, aucune action en jeu.
- Le serveur écoute sur `127.0.0.1` par défaut. Ne le lancez pas sur `0.0.0.0`
  si vous ne voulez pas exposer l'outil sur votre réseau.
- Le mot de passe du lockfile ne quitte jamais le processus : il n'est ni loggé,
  ni envoyé au navigateur.
- L'usage de l'API locale du client est courant pour les overlays et assistants
  de draft. Ça reste un usage non officiel : gardez l'outil en lecture seule, ne
  l'utilisez pas pour automatiser des actions et vérifiez les règles Riot en
  vigueur. L'outil ne peut pas, par lui-même, pick ou ban à votre place.
- Les stats Lolalytics sont des données publiques agrégées, récupérées en petit
  volume et mises en cache.

## Structure

```
server.mjs             serveur HTTP, pont LCU, assemblage de l'état
src/lcu.mjs            découverte du lockfile, auth, GET read-only
src/engine.mjs         scoring des picks/bans, win estimate et analyse des compos
src/roles.mjs          rôles, libellés et normalisation
src/enemyRoles.mjs     inférence des rôles adverses + overrides manuels
src/rank.mjs           rang LCU → palier de stats, libellés, parsing
src/version.mjs        comparaison de patch client / snapshot et versions app
src/demo.mjs           simulation complète de champ select (mode démo)
public/                interface (HTML/CSS/JS, zéro framework)
src-tauri/             coque desktop Tauri 2 + WebView2 (fenêtre classique)
scripts/build-data.mjs construction du snapshot de stats
data/meta.json         snapshot stats + champions
test/                  tests moteur + simulation (node --test)
```

### Comment le score est calculé

Poids par défaut : **méta 30 %, matchup 50 %, compo 20 %**. Les poids sont
redistribués quand une information manque (pas de matchup) ; **la maîtrise n’est
plus utilisée dans le score ni dans le tri**. Un candidat doit être possédé (ou
en rotation gratuite), ne pas être déjà pické, banni ou hover par un coéquipier,
et avoir un minimum de données sur le rôle. Le matchup de lane est cherché dans
les deux sens et la confiance dépend de la taille de l'échantillon. Les rôles
adverses devinés servent au matchup et aux bans ; l’estimation de win est une
heuristique explicitement affichée.

Les bans ne sont proposés que si l'équipe adverse a encore un rôle sans champion.
Ils ciblent les counters de ta pré-sélection, ton propre pré-pick n'est jamais
proposé au ban, et un malus évite de recommander un top pick que tu veux jouer.

## Tests

```bash
npm test
```

44 tests couvrent le moteur, les règles de pool/bans, les matchups, la
simulation de démo, l’inférence des rôles adverses, le mapping rang → palier,
la détection de patch et la comparaison de versions.

## Limitations connues

- Les winrates/pick/ban/tier suivent ton palier solo. Les **deltas de matchup**
  suivent aussi le palier via des packs préchargés pour Or et Platine ; les
  autres paliers sont construits à la demande dès que le joueur est détecté,
  avec Émeraude+ en fallback pendant la construction.
- Les stats Lolalytics sont **globales**, sans filtre de région pour l’instant
  (cible EUW).
- Le rafraîchissement du snapshot demande Internet et ~40 s ; il est déclenché
  par l’entrée Données et conserve l’ancien fichier en cas d’échec.
- Le rang est rafraîchi à l’entrée en champ select, sinon mis en cache 5 min ;
  `--tier` permet de forcer un palier. Vérifié en direct sur un compte Platine.
- Sans rang détecté (non classé ou endpoint indisponible), les stats utilisées
  sont celles d'Émeraude+.
- En blind pick, le rôle reste manuel : sans sélection, le classement se fait
  par lane principale.
- Les rôles adverses et la barre de win sont des estimations ; l’interface
  permet de corriger un rôle, pas la probabilité.
- La mise à jour de l’app télécharge et lance l’installeur officiel (upgrade en
  place, sans désinstallation), mais l’installation reste interactive ; pas
  d’auto-update silencieux. L’installeur reste non signé (SmartScreen).
- L'outil dépend du lockfile : s'il n'est pas trouvé, démarrez le client ou
  passez `--lockfile`.
- La coque desktop reste une fenêtre classique : pas d’overlay, pas d’always-on-top.
- L’app Tauri nécessite Node.js installé (elle ne l’embarque pas).

---

Projet personnel, non affilié à Riot Games. League of Legends est une marque de
Riot Games, Inc.
