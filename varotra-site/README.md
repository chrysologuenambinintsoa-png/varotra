# Varotra — site vitrine statique

Site vitrine de présentation du logiciel de gestion commerciale local
**Varotra** : accueil, contact, FAQ, conditions générales d'utilisation (CGU),
licences annuelles et téléchargements Windows / Android.

Aucun build, aucune dépendance : HTML + CSS + JavaScript vanilla.

## Structure

```
varotra-site/
├── index.html              # Toutes les pages (routage par hash : #/, #/contact, #/faq, #/cgu)
├── assets/
│   ├── css/style.css       # Palette et styles — variables :root en tête de fichier
│   ├── js/main.js          # Routage, thèmes sombre/clair, i18n FR/MG/EN, révélations, accordéon, formulaire
│   └── img/favicon.svg     # Favicon (décliné du logo)
└── downloads/              # Installateurs à déposer ici (voir LISEZ-MOI.txt)
```

## Lancer le site en local

Sous Windows, double-cliquez sur `scripts/start-site.bat` : le script démarre
un serveur local sur le port `8000` puis ouvre automatiquement le navigateur.

Vous pouvez aussi lancer le serveur manuellement :

```bash
cd varotra-site
python -m http.server 8000 --bind 127.0.0.1
# puis http://localhost:8000
```

## Personnaliser

- **Couleurs** : bloc `:root` en tête de `assets/css/style.css`
  (navy `#001233 → #8fa8e4`, orange `#f07800`, fonds `#050a1d → #0a1f5c`).
- **Thème clair** : bloc `html[data-theme="light"]` juste après `:root`
  (mêmes variables, valeurs claires ; les blocs marine y sont re-scopés).
- **Contenus** : tout est dans `index.html`, section par section, balises
  sémantiques commentées par page.
- **Coordonnées** : recherchez `contact@varotra.site` et `+261 33 40 161 36`.
- **Prix de la licence** : recherchez `200 000 Ar`, `300 000 Ar` et `500 000 Ar` (cartes licence, FAQ, note
  téléchargements, footer).
- **Formulaire de contact** : il valide les champs côté navigateur et ouvre
  l'application de messagerie par défaut avec un courriel prérempli destiné à
  `contact@varotra.site`. Le visiteur doit envoyer ce courriel lui-même ; le
  site statique ne stocke ni ne transmet les demandes.

## Installateurs (boutons de téléchargement)

L'installateur Windows officiel est livré sous le nom
`VAROTRA_1.0.0_x64_en-US.msi`. Pour publier une nouvelle version, remplacez
ce fichier et mettez à jour la version affichée dans la page.

Le téléchargement Android est préparé mais désactivé tant que l'APK officiel signé n'est pas publié. À sa réception, remplacer les boutons « APK Android bientôt disponible » par un lien de téléchargement direct vers le fichier APK officiel.

## Thème sombre / clair

Le bouton lune/soleil de la barre de navigation bascule le thème. Le choix est
mémorisé dans `localStorage` (`varotra-theme`) et, à la première visite, suit
la préférence système (`prefers-color-scheme`). Le thème est appliqué avant le
premier rendu (script dans le `<head>` d'`index.html`) : aucun flash blanc.

Les blocs « marine » (barre de navigation, hero, maquettes applicatives, bloc
CTA, pied de page) gardent volontairement leur fond sombre dans le thème clair :
leurs variables sont re-scopées dans `html[data-theme="light"]` de
`assets/css/style.css`, avec `color:var(--text)` pour les textes hérités.

## Langues : français, malagasy, english

Le bouton « FR » de la barre de navigation ouvre le sélecteur
(Français / Malagasy / English). La langue choisie est mémorisée
(`varotra-lang`) et s'applique aux textes, aux `placeholder`, aux
`aria-label`, à `<html lang>` et au titre de la page.

Pour modifier une traduction : dictionnaire `I18N` en tête de
`assets/js/main.js` (mêmes clés dans les 3 langues). Pour traduire un nouvel
élément : ajoutez `data-i18n="ma.cle"` dans `index.html` et la clé dans le
dictionnaire ; `data-i18n-ph` pour les placeholders, `data-i18n-aria` pour
les `aria-label`.

Note : le corps des CGU reste publié en français (version qui fait foi), avec
une note traduite dans chaque langue.

## Routage

Le routage se fait par ancre (`#/`, `#/contact`, `#/faq`, `#/cgu`) dans
`assets/js/main.js` : tableaux `ROUTES` et `PAGE_OF`. Pour ajouter une page :
créez un bloc `<div class="page" id="page-…">` dans `index.html`, ajoutez
l'entrée dans les deux tableaux, puis un lien `data-route`.

## Déployer

Hébergeur statique quelconque (le site est 100 % statique) :

- **Netlify / Vercel** : glisser-déposer le dossier `varotra-site/`.
- **GitHub Pages** : pousser le dossier à la racine d'un dépôt (Settings → Pages).
- **Nginx / Apache** : copier le dossier dans le répertoire servi
  (`/var/www/varotra/` par exemple).

Pensez à : déposer les installateurs réels dans `downloads/`, faire relire
les CGU par votre conseil juridique, et activer HTTPS (obligatoire pour le
verrou `backdrop-filter` net et le référencement).
