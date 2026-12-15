/* ============================================================
   Varotra — vitrine statique
   Routage par hash · Thème sombre/clair · i18n FR/MG/EN
   Révélations au scroll · Accordéon · Formulaire de contact
   ============================================================ */
(function () {
  "use strict";
  var topnav = document.getElementById("topnav");
  var progress = document.getElementById("progress");
  var burger = document.getElementById("burger");
  var mobileMenu = document.getElementById("mobileMenu");
  var themeBtn = document.getElementById("themeBtn");
  var langBtn = document.getElementById("langBtn");
  var langCode = document.getElementById("langCode");
  var langMenu = document.getElementById("langMenu");
  var pages = document.querySelectorAll(".page");
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var splash = document.getElementById("siteSplash");
  var splashLogo = document.getElementById("siteSplashLogo");
  document.documentElement.classList.add("reveal-ready");

  function dismissSplash() {
    if (!splash) return;
    splash.classList.add("done");
    document.body.classList.remove("splash-active");
    window.setTimeout(function () { splash.remove(); }, 500);
  }
  if (splash) {
    if (splashLogo) {
      splashLogo.src = "assets/img/Varotra_logo_anime.svg?v=" + Date.now();
    }
    document.body.classList.add("splash-active");
    window.setTimeout(dismissSplash, reduced ? 400 : 5000);
  }

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  /* ---------- i18n : dictionnaire FR / MG / EN ---------- */
  var I18N = {
  fr: {
    title: "Varotra — Gestion commerciale offline-first pour commerces malgaches",
    "nav.home": "Accueil", "nav.feat": "Fonctionnalités", "nav.dl": "Télécharger", "nav.faq": "FAQ", "nav.cgu": "CGU", "nav.cta": "Demander une démo", "nav.theme": "Changer de thème", "nav.lang": "Choisir la langue", "nav.menu": "Ouvrir le menu",
    "h.t1": "Gérez votre commerce ", "h.t2": "même hors ligne",
    "h.lead": "Caisse, stock, achats et comptabilité dans une seule application locale, conçue pour les commerces malgaches.",
    "h.cta2": "Découvrir les fonctionnalités",
    "s.session": "Caisse · Session du jour", "s.ok": "ouverte", "s.k1l": "Recherche produit", "s.k2l": "Sélection client", "s.k3l": "Encaisser", "s.inv": "Stock · Lots & péremption", "s.sync": "à jour", "s.cmd": "Achat fournisseur · Réception", "s.warn": "partielle", "s.journal": "Comptabilité · Écriture générée", "s.ok2": "équilibrée",
    "f.kick": "Fonctionnalités", "f.h2": "Du comptoir au journal comptable", "f.intro": "Varotra couvre les opérations quotidiennes du magasin et conserve une trace cohérente entre la vente, le stock, les achats, les finances et la comptabilité.",
    "f1t": "Caisse & ventes", "f1p": "Recherche, scan, remise, paiement mixte, monnaie rendue, ventes à crédit, paniers en attente et clôture de caisse avec écart comptabilisé.",
    "f2t": "Produits & stock", "f2p": "SKU, codes-barres, variantes, lots, péremption FEFO, inventaire physique, ajustements, pertes, alertes et valorisation FIFO/CUMP.",
    "f3t": "Équipe & permissions", "f3p": "Six rôles système, rôles personnalisés, activation des comptes et permissions par module. Les droits modifiés invalident les sessions concernées.",
    "f4t": "Achats & fournisseurs", "f4p": "Fiches fournisseurs, commandes, réceptions partielles ou complètes, lots, dettes, paiements et documents associés — sans envoi automatique de commande.",
    "f5t": "Clients & crédit", "f5p": "Fiches clients, limites de crédit, ventes à crédit, encaissements partiels et relevés de compte détaillant les débits et crédits.",
    "f6t": "Comptabilité & rapports", "f6p": "Écritures automatiques, balance, grand livre, TVA, clôture d'exercice, marges et exports PDF/CSV fidèles aux données du logiciel.",
    "sy.kick": "Votre journée avec Varotra", "sy.h2": "Une activité maîtrisée, du matin au bilan", "sy.intro": "Varotra accompagne chaque moment clé du magasin pour vous faire gagner du temps et garder une vision claire de votre activité.", "sy.promise": "Simple à utiliser, même sans Internet",
    "sy1time": "Avant l'ouverture", "sy1t": "Préparez votre journée", "sy1p": "Ouvrez la caisse, vérifiez les produits disponibles et retrouvez immédiatement les informations utiles à votre équipe.", "sy1result": "Un magasin prêt à vendre",
    "sy2time": "Pendant les ventes", "sy2t": "Encaissez sans ralentir le comptoir", "sy2p": "Recherchez vos produits, appliquez les remises, acceptez plusieurs moyens de paiement et imprimez le reçu en quelques gestes.", "sy2result": "Chaque vente enregistrée avec précision",
    "sy3time": "À la fermeture", "sy3t": "Clôturez avec une vue complète", "sy3p": "Contrôlez les ventes, les paiements, les stocks et les écarts, puis consultez votre bilan sans avoir à recompter les informations.", "sy3result": "Une journée claire et traçable",
    "se.kick": "Sécurité", "se.h2": "Des contrôles pensés pour le magasin",
    "se1": "Mot de passe Argon2id, PIN, verrouillage automatique et code de récupération.",
    "se2": "Permissions granulaires par module et rôles personnalisés selon les besoins de l'équipe.",
    "se3": "Journal d'audit des actions sensibles, consultable par le propriétaire.",
    "se4": "Appareils terminaux reliés par code temporaire et jeton révoquable.",
    "se5": "Sauvegardes locales avec vérification SHA-256 et restauration sécurisée.",
    "sep1": "Argon2id · PIN · verrouillage", "sep2": "RBAC · 6 rôles système", "sep3": "Audit · actions sensibles tracées", "sep4": "Terminal · révocation immédiate", "sep5": "Sauvegarde · SHA-256 vérifié",
    "li.kick": "Licences", "li.h2": "Choisissez la licence adaptée à votre réseau", "li.intro": "Chaque offre est valable un an et comprend l'accès aux modules de gestion, la synchronisation entre les postes autorisés et l'activation hors ligne.",
    "li.period": "par an", "li.choose": "Choisir cette licence", "li.recommended": "Recommandée",
    "li.p1.label": "Solo", "li.p1.title": "Magasin unique", "li.p1.desc": "Pour un établissement avec un seul appareil connecté.", "li.p1.f1": "1 magasin", "li.p1.f2": "1 appareil", "li.p1.f3": "Caisse, stock, achats, clients, finance et comptabilité",
    "li.p2.label": "Commerce", "li.p2.title": "Jusqu'à 3 magasins", "li.p2.desc": "Pour plusieurs points de vente avec des postes spécialisés.", "li.p2.f1": "Jusqu'à 3 magasins rattachés", "li.p2.f2": "1 poste administrateur", "li.p2.f3": "2 caisses, 1 stock et 1 comptable par magasin",
    "li.p3.label": "Multi-magasins", "li.p3.title": "Jusqu'à 6 magasins", "li.p3.desc": "Pour un réseau étendu avec un poste dédié à chaque fonction.", "li.p3.f1": "Jusqu'à 6 magasins rattachés", "li.p3.f2": "1 poste administrateur", "li.p3.f3": "2 caisses, 1 stock et 1 comptable par magasin",
    "dl.kick": "Télécharger", "dl.h2": "Installez Varotra sur Windows et Android", "dl.intro": "La version Windows est disponible au téléchargement. L'APK Android signé sera publié ici dès qu'il sera disponible.",
    "dl.wt": "Varotra pour Windows", "dl.wp": "Application desktop complète pour Windows 10/11 : caisse, stock, achats, clients, finance, comptabilité, rapports et sauvegardes locales.", "dl.wb": "Télécharger pour Windows",
    "dl.at": "Varotra pour Android", "dl.ap": "L'APK Android signé sera disponible ici dès sa publication.", "dl.ab": "APK Android bientôt disponible",
    "dl.note": "Besoin d'une licence d'activation ?", "dl.notea": "Demandez-la ici", "dl.note2": " — les tarifs annuels sont présentés ci-dessus.",
    "cta.h2": "Pilotez votre commerce, même sans connexion Internet", "cta.p": "Gérez vos ventes, vos stocks, vos achats et votre comptabilité depuis une solution conçue pour les commerces malgaches.", "cta.link": "Demander une démonstration",
    "ct.kick": "Contact", "ct.h2": "Parlons de vos magasins", "ct.intro": "Une question, une démo, une activation ? Remplissez le formulaire : nous revenons vers vous sous un jour ouvré.",
    "ct.l1": "Nom complet", "ct.l2": "E-mail", "ct.l3": "Téléphone (facultatif)", "ct.l4": "Sujet", "ct.l5": "Votre message",
    "ct.ph1": "Ex. Rakoto Jean", "ct.ph2": "ex. vous@magasin.mg", "ct.ph3": "ex. +261 34 00 000 00", "ct.ph4": "Décrivez vos magasins, le nombre de caisses, votre situation réseau…",
    "ct.e1": "Merci d'indiquer votre nom.", "ct.e2": "Adresse e-mail invalide.", "ct.e3": "Merci d'écrire quelques mots (20 caractères minimum).",
    "ct.o1": "Demande de démo", "ct.o2": "Licence & activation", "ct.o3": "Assistance technique", "ct.o4": "Accompagnement à l'installation", "ct.o5": "Autre",
    "ct.submit": "Préparer le courriel", "ct.ok": "Votre application de messagerie devrait s'ouvrir avec votre demande. Envoyez le courriel pour finaliser, ou écrivez-nous à contact@varotra.site.", "ct.ch3": "Coordonnées", "ct.whatsapp": "Écrivez-nous sur WhatsApp",
    "ct.r4": "Lun–Ven, 9h–17h (heure locale)",
    "ct.fh3": "Besoin d'une démonstration ?", "ct.fp": "Présentez-nous votre activité, vos modes de paiement, votre gestion des stocks et votre organisation d'équipe.", "ct.fb": "Préparer une demande",
    "ct.dh3": "Prêt à installer ?", "ct.dp": "L'installateur Windows se télécharge directement sur le site. L'assistant initial configure le magasin avant l'activation de la licence.", "ct.db": "Aller aux téléchargements",
    "fq.kick": "FAQ", "fq.h2": "Questions fréquentes", "fq.intro": "Les réponses courtes aux situations que nous voyons le plus. Une question manque ? Le formulaire de contact reste le moyen le plus direct de nous joindre.",
    "fq1q": "Varotra fonctionne-t-il vraiment sans Internet ?", "fq1a": "Oui. Les ventes, mouvements de stock, achats et écritures sont enregistrés localement dans SQLite. Le logiciel reste utilisable pendant une coupure ; la synchronisation centrale n'est pas nécessaire au fonctionnement quotidien.",
    "fq2q": "Comment les ventes et les mouvements de stock sont-ils suivis ?", "fq2a": "Chaque mouvement est enregistré avec son origine : vente, achat, ajustement, perte ou inventaire. Le stock affiche les niveaux, la valeur CUMP/FIFO, les alertes et l'historique complet.",
    "fq3q": "Sur quels appareils tourne Varotra ?", "fq3a": "Varotra est actuellement une application desktop Windows pour Windows 10/11. L'installateur officiel est disponible dans la section « Télécharger ».",
    "fq4q": "Qui peut voir quoi dans l'application ?", "fq4a": "Six rôles système sont disponibles : propriétaire, administrateur, responsable, gestionnaire de stock, comptable et caissier. Des rôles personnalisés peuvent être créés avec des permissions par module.",
    "fq5q": "Comment se passe l'installation et l'enrôlement d'une nouvelle caisse ?", "fq5a": "Après l'installation, l'assistant crée le magasin et le compte administrateur. Pour la synchronisation centrale, l'administrateur génère un code valable 15 minutes ou un QR code, puis le terminal est lié avec son rôle choisi.",
    "fq6q": "Mes données sont-elles chiffrées ? Où sont-elles stockées ?", "fq6a": "La base SQLite, les fichiers et les sauvegardes restent sur l'ordinateur du magasin. Les sauvegardes peuvent être vérifiées avec SHA-256 et restaurées avec une copie de sécurité préalable. Les identifiants locaux ne sont pas répliqués par le flux de synchronisation.",
    "fq7q": "Comment Varotra gère-t-il les fournisseurs ?", "fq7a": "Les fournisseurs sont gérés localement : fiches, conditions, dettes, paiements et documents. Les commandes et réceptions sont enregistrées dans Achats. Aucun portail fournisseur ni envoi automatique n'est proposé.",
    "fq8q": "Puis-je consolider plusieurs magasins dans une comptabilité unique ?", "fq8a": "La comptabilité est locale à chaque installation. La synchronisation centrale permet de rattacher des appareils à un magasin, mais les comptes fournisseurs et clients ne sont pas des rôles salariés.",
    "fq9q": "Combien ça coûte ?", "fq9a": "Les licences sont annuelles : 200 000 Ar pour un magasin et un appareil, 300 000 Ar jusqu'à 3 magasins, ou 500 000 Ar jusqu'à 6 magasins.",
    "fq10q": "Comment démarrer concrètement ?", "fq10a": "1) Installez Varotra. 2) Créez le magasin et le compte administrateur. 3) Configurez produits, taxes, caisse et équipe. 4) Testez une vente, un achat, un inventaire puis votre sauvegarde. 5) Activez la licence.",
    "cg.kick": "Conditions générales d'utilisation", "cg.h2": "CGU — Varotra", "cg.intro": "Les présentes conditions régissent l'accès et l'utilisation du logiciel Varotra (application de gestion commerciale et services associés). En créant un compte, en enrôlant un appareil ou en utilisant l'application, vous acceptez ces conditions.",
    "cg.notice": "Note : le corps des présentes CGU est publié en français, version qui fait foi ; les titres sont traduits à titre indicatif.",
    "cg.t1": "1. Définitions", "cg.t2": "2. Objet", "cg.t3": "3. Comptes & rôles", "cg.t4": "4. Licences", "cg.t5": "5. Données", "cg.t6": "6. Sécurité", "cg.t7": "7. Support", "cg.t8": "8. Responsabilité", "cg.t9": "9. Résiliation", "cg.t10": "10. Droit applicable",
    "cg.h1": "1. Définitions", "cg.h2b": "2. Objet et champ d'application", "cg.h3": "3. Comptes, rôles et obligations de l'Utilisateur", "cg.h4": "4. Licences et enrôlement des Appareils", "cg.h5": "5. Données du magasin", "cg.h6": "6. Sécurité et disponibilité", "cg.h7": "7. Support et service client", "cg.h8": "8. Responsabilité", "cg.h9": "9. Résiliation", "cg.h10": "10. Droit applicable et évolutions",
    "ft.tag": "Encaissez, suivez le stock et tenez vos comptes, même sans Internet.",
    "ft.h1": "Produit", "ft.l2": "Licences annuelles dès 200 000 Ar", "ft.h2": "Contact", "ft.l5": "Formulaire", "ft.whatsapp": "WhatsApp", "ft.h3": "Légal", "ft.l8": "Conditions d'utilisation", "ft.l9": "Données & confidentialité",
    "ft.note1": "© {year} Varotra. Tous droits réservés.", "ft.note2": "Antananarivo 🇲🇬"
  },
  mg: {
    title: "Varotra — Fitantanana ara-barotra offline ho an'ny fivarotana malagasy",
    "nav.home": "Fandraisana", "nav.feat": "Endri-javatra", "nav.dl": "Hampidina", "nav.faq": "FAQ", "nav.cgu": "Fepetra", "nav.cta": "Mangataka demo", "nav.theme": "Hanova ny endrika", "nav.lang": "Safidio ny fiteny", "nav.menu": "Sokafy ny menio",
    "h.t1": "Tantano ny fivarotanao ", "h.t2": "na tsy misy Internet aza",
    "h.lead": "Caisse, tahiry, fividianana ary kaonty ao anaty rindrambaiko iray natao ho an'ny fivarotana malagasy.",
    "h.cta2": "Hijery ny endri-javatra",
    "s.session": "Caisse · Session androany", "s.ok": "misokatra", "s.k1l": "Fikarohana vokatra", "s.k2l": "Safidy mpanjifa", "s.k3l": "Mandoa", "s.inv": "Tahiry · Lot & lany daty", "s.sync": "vaovao", "s.cmd": "Fividianana mpamatsy · Fandraisana", "s.warn": "ampahany", "s.journal": "Kaonty · Fanoratana voavolavola", "s.ok2": "voalanjalanja",
    "f.kick": "Endri-javatra", "f.h2": "Avy amin'ny caisse hatramin'ny diarin-kaonty", "f.intro": "Manarona ny asa isan'andro amin'ny fivarotana ny Varotra ary mitazona soratra mifandraika eo amin'ny varotra, tahiry, fividianana, vola ary kaonty.",
    "f1t": "Caisse & varotra", "f1p": "Fikarohana, scan, fihenam-bidy, fandoavana mifangaro, vola havaly, varotra trosa, panier miandry ary fanakatonana caisse.",
    "f2t": "Vokatra & tahiry", "f2p": "SKU, barcode, variants, lot, lany daty FEFO, fanisana ara-batana, fanitsiana, fahaverezana, fampitandremana ary tombana FIFO/CUMP.",
    "f3t": "Ekipa & alalana", "f3p": "Andraikitra rafitra enina, andraikitra natao manokana, fampiasana kaonty ary alalana isaky ny maody.",
    "f4t": "Fividianana & mpamatsy", "f4p": "Ficha mpamatsy, baiko, fandraisana ampahany na feno, lot, trosa, fandoavana ary antontan-taratasy — tsy misy fandefasana baiko ho azy.",
    "f5t": "Mpanjifa & trosa", "f5p": "Ficha mpanjifa, fetra trosa, varotra trosa, fandoavana ampahany ary tatitra kaonty.",
    "f6t": "Kaonty & tatitra", "f6p": "Fanoratana ho azy, balance, grand livre, TVA, fanakatonana, tombontsoa ary fanondranana PDF/CSV.",
    "sy.kick": "Ny androanao miaraka amin'ny Varotra", "sy.h2": "Fivarotana voafehy, avy amin'ny maraina hatramin'ny bilan", "sy.intro": "Manampy anao amin'ny fotoana manan-danja rehetra ao amin'ny fivarotana ny Varotra mba hahafahanao mitsitsy fotoana sy mahita mazava ny asa.", "sy.promise": "Tsotra ampiasaina, na tsy misy Internet aza",
    "sy1time": "Alohan'ny fanokafana", "sy1t": "Manomàna ny androanao", "sy1p": "Sokafy ny caisse, zahao ny vokatra misy ary mahita avy hatrany ny fampahalalana ilain'ny ekipanao.", "sy1result": "Fivarotana vonona hivarotra",
    "sy2time": "Mandritra ny varotra", "sy2t": "Mandoa tsy mampiadana ny comptoir", "sy2p": "Tadiavo ny vokatra, ampiharo fihenam-bidy, ekena fomba fandoavana maro ary alaivo ny rosia amin'ny hetsika vitsivitsy.", "sy2result": "Varotra tsirairay voasoratra marina",
    "sy3time": "Rehefa mikatona", "sy3t": "Akato miaraka amin'ny fijery feno", "sy3p": "Zahao ny varotra, fandoavana, tahiry ary fahasamihafana, avy eo jereo ny bilan tsy mila manisa indray.", "sy3result": "Andro mazava sy azo arahin'izy",
    "se.kick": "Fiarovana", "se.h2": "Fanaraha-maso natao ho an'ny fivarotana",
    "se1": "Teny miafina Argon2id, PIN, hidin-trano ho azy ary kaody famerenana.",
    "se2": "Alalana amin'ny maody sy andraikitra natao manokana.",
    "se3": "Diarin'ny hetsika mampidi-doza, azo jeren'ny tompo.",
    "se4": "Terminal mifandraika amin'ny kaody vonjimaika sy jeton azo esorina.",
    "se5": "Backup eo an-toerana miaraka amin'ny fanamarinana SHA-256 sy famerenana azo antoka.",
    "sep1": "Argon2id · PIN · hidina", "sep2": "RBAC · 6 andraikitra rafitra", "sep3": "Audit · hetsika voarakitra", "sep4": "Terminal · fanesorana avy hatrany", "sep5": "Backup · SHA-256 voamarina",
    "li.kick": "Licence", "li.h2": "Safidio ny licence mifanaraka amin'ny tambajotrao", "li.intro": "Manan-kery herintaona ny tolotra tsirairay ary misy ny fidirana amin'ny maody fitantanana, synchronization eo amin'ny poste voaome alalana ary fampandehanana offline.",
    "li.period": "isan-taona", "li.choose": "Safidio ity licence ity", "li.recommended": "Soso-kevitra",
    "li.p1.label": "Solo", "li.p1.title": "Fivarotana iray", "li.p1.desc": "Ho an'ny toeram-pivarotana iray misy fitaovana iray mifandray.", "li.p1.f1": "Fivarotana 1", "li.p1.f2": "Fitaovana 1", "li.p1.f3": "Caisse, tahiry, fividianana, mpanjifa, vola ary kaonty",
    "li.p2.label": "Commerce", "li.p2.title": "Hatramin'ny fivarotana 3", "li.p2.desc": "Ho an'ny toerana fivarotana maromaro misy poste manokana.", "li.p2.f1": "Hatramin'ny fivarotana 3 mifamatotra", "li.p2.f2": "Poste administrateur 1", "li.p2.f3": "Caisse 2, tahiry 1 ary kaonty 1 isaky ny fivarotana",
    "li.p3.label": "Multi-fivarotana", "li.p3.title": "Hatramin'ny fivarotana 6", "li.p3.desc": "Ho an'ny tambajotra lehibe misy poste manokana isaky ny asa.", "li.p3.f1": "Hatramin'ny fivarotana 6 mifamatotra", "li.p3.f2": "Poste administrateur 1", "li.p3.f3": "Caisse 2, tahiry 1 ary kaonty 1 isaky ny fivarotana",
    "dl.kick": "Hampidina", "dl.h2": "Ampidiro ny Varotra amin'ny Windows sy Android", "dl.intro": "Azo alaina ny kinova Windows. Havoaka eto ny APK Android voasonia rehefa vonona.",
    "dl.wt": "Varotra ho an'ny Windows", "dl.wp": "Rindrambaiko desktop feno ho an'ny Windows 10/11: caisse, tahiry, fividianana, mpanjifa, vola, kaonty, tatitra ary backup.", "dl.wb": "Hampidina ho an'ny Windows",
    "dl.at": "Varotra ho an'ny Android", "dl.ap": "Havoaka eto ny APK Android voasonia rehefa vonona.", "dl.ab": "Ho azo alaina tsy ho ela ny APK Android",
    "dl.note": "Mila licence fanetsana?", "dl.notea": "Angataho eto", "dl.note2": " — aseho eo ambony ny vidiny isan-taona.",
    "cta.h2": "Tantano ny fivarotanao, na tsy misy Internet aza", "cta.p": "Ampiraiso ao amin'ny vahaolana iray ny varotra, ny tahiry, ny fividianana ary ny kaonty.", "cta.link": "Mangataka demo",
    "ct.kick": "Contact", "ct.h2": "Andao resaka momba ny fivarotanao", "ct.intro": "Mpanontaniana, demo, na fanetsana? Fenoy ny endrika: hamaly anao isika ao anatin'ny andro fiasana iray.",
    "ct.l1": "Anarana feno", "ct.l2": "E-mail", "ct.l3": "Finday (tsy voatery)", "ct.l4": "Lohahevitra", "ct.l5": "Ny hafatrao",
    "ct.ph1": "oh: Rakoto Jean", "ct.ph2": "oh: ianao@fivarotana.mg", "ct.ph3": "oh: +261 34 00 000 00", "ct.ph4": "Faroay ny fivarotanao, ny isan'ny caisse, ny toe-draharaha réseau…",
    "ct.e1": "Azafady ampio ny anaranao.", "ct.e2": "Adiresy e-mail tsy mety.", "ct.e3": "Azafady manorata teny vitsivitsy (litera 20 farafahakeliny).",
    "ct.o1": "Fangatahana demo", "ct.o2": "Licence & fanetsana", "ct.o3": "Fanampiana ara-teknika", "ct.o4": "Fanampiana fametrahana", "ct.o5": "Hafa",
    "ct.submit": "Manomàna ny e-mail", "ct.ok": "Tokony hisokatra ny rindranasa mailakao miaraka amin'ny fangatahanao. Alefaso ilay mailaka hamita ny fangatahana, na manorata amin'ny contact@varotra.site.", "ct.ch3": "Antso sy adiresy", "ct.whatsapp": "Manorata aminay amin'ny WhatsApp",
    "ct.r4": "Alatsinainy–Zoma, 9h–17h (ora eo an-toerana)",
    "ct.fh3": "Mila demo?", "ct.fp": "Lazao anay ny asa, fomba fandoavana, fitantanana tahiry ary fandaminana ekipanao.", "ct.fb": "Manomana fangatahana",
    "ct.dh3": "Vonona hametraka?", "ct.dp": "Azo alaina mivantana amin'ny tranonkala ny installer Windows. Ny assistant voalohany dia mandamina ny fivarotana alohan'ny fampandehanana licence.", "ct.db": "Mandeha any amin'ny fampidinana",
    "fq.kick": "FAQ", "fq.h2": "Fanontaniana matetika", "fq.intro": "Valiny fohy amin'ny toe-javatra hitantsika matetika indrindra. Misy fanontaniana tsy hita? Ny endrika fifandraisana no fomba fohy indrindra hifandraisana aminay.",
    "fq1q": "Miasa tokoa tsy misy Internet ny Varotra?", "fq1a": "Eny. Voasoratra eo an-toerana ao amin'ny SQLite ny varotra, fihetsehana tahiry, fividianana ary fanoratana. Miasa mandritra ny interruption ny rindrambaiko.",
    "fq2q": "Ahoana ny fanaraha-maso varotra sy fihetsehana tahiry?", "fq2a": "Ny hetsika tsirairay dia voasoratra miaraka amin'ny fiaviany: varotra, fividianana, fanitsiana, fahaverezana na fanisana.",
    "fq3q": "Amin'ny fitaovana inona no mihazakazaka ny Varotra?", "fq3a": "Rindrambaiko desktop Windows ho an'ny Windows 10/11 ny Varotra. Azo alaina ny installer ofisialy.",
    "fq4q": "Iza no mahita inona ao amin'ny rindrambaiko?", "fq4a": "Misy andraikitra rafitra enina: tompo, administrateur, responsable, mpitantana tahiry, kaonty ary caissier. Azo amboarina ny andraikitra manokana.",
    "fq5q": "Ahoana ny fametrahana sy ny fampidirana terminal vaovao?", "fq5a": "Aorian'ny fametrahana, ny assistant dia mamorona ny fivarotana sy kaonty administrateur. Ho an'ny synchronization, ny administrateur dia mamorona kaody 15 minitra na QR code.",
    "fq6q": "Aiza no itoeran'ny angonako?", "fq6a": "Mijanona eo amin'ny solosaina ny database SQLite, rakitra ary backup. Azo hamarinina amin'ny SHA-256 ny backup ary averina miaraka amin'ny kopia fiarovana.",
    "fq7q": "Ahoana ny fitantanana mpamatsy?", "fq7a": "Tantanana eo an-toerana ny mpamatsy: ficha, fepetra, trosa, fandoavana ary antontan-taratasy. Tsy misy portail na fandefasana baiko ho azy.",
    "fq8q": "Afaka mampivondrona fivarotana maro amin'ny kaonty iray ve?", "fq8a": "Eo an-toerana isaky ny fametrahana ny kaonty. Ny synchronization dia mampifandray terminal amin'ny fivarotana; tsy andraikitra mpiasa ny kaonty mpamatsy na mpanjifa.",
    "fq9q": "Ohatrinona ny vidiny?", "fq9a": "Licence isan-taona: 200 000 Ar ho an'ny fivarotana iray sy fitaovana iray, 300 000 Ar hatramin'ny fivarotana 3, na 500 000 Ar hatramin'ny fivarotana 6.",
    "fq10q": "Ahoana ny fanombohana?", "fq10a": "1) Ampidiro ny Varotra. 2) Amorony ny fivarotana sy kaonty administrateur. 3) Amboary ny vokatra, hetra, caisse ary ekipa. 4) Andramo varotra, fividianana, fanisana ary backup. 5) Ampandehano ny licence.",
    "cg.kick": "Fepetra fototra amin'ny fampiasana", "cg.h2": "Fepetra — Varotra", "cg.intro": "Ireo fepetra ireo dia mitantana ny fidirana sy ny fampiasana ny rindrambaiko Varotra (rindrambaiko fitantanana ara-barotra sy ny tolotra mifandraika aminy). Rehefa mamorona kaonta, manoratra fitaovana na mampiasa ny rindrambaiko ianao, manaiky ireo fepetra ireo ianao.",
    "cg.notice": "Fanamarihana: ny teny frantsay eto ambany no dikan'ny fepetra manan-kery; ny lohateny dia nadika ho fanazavana fotsiny.",
    "cg.t1": "1. Fammariana", "cg.t2": "2. Tanjona", "cg.t3": "3. Kaonta & andraikitra", "cg.t4": "4. Licence", "cg.t5": "5. Angon'ny fivarotana", "cg.t6": "6. Fiarovana", "cg.t7": "7. Fanampiana", "cg.t8": "8. Andraikitra", "cg.t9": "9. Fampitsaharana", "cg.t10": "10. Lalàna manan-kery",
    "cg.h1": "1. Fammariana", "cg.h2b": "2. Tanjona sy sehatra", "cg.h3": "3. Kaonta, andraikitra ary adidy an'ny mpampiasa", "cg.h4": "4. Licence sy fanoratana ny Fitaovana", "cg.h5": "5. Angon'ny fivarotana", "cg.h6": "6. Fiarovana sy fahafahana", "cg.h7": "7. Fanampiana sy tolotra amin'ny mpanjifa", "cg.h8": "8. Andraikitra", "cg.h9": "9. Fampitsaharana", "cg.h10": "10. Lalàna manan-kery sy fivoarana",
    "ft.tag": "Manaova varotra, araho ny tahiry ary tantano ny kaonty, na tsy misy Internet aza.",
    "ft.h1": "Vokatra", "ft.l2": "Licence isan-taona manomboka amin'ny 200 000 Ar", "ft.h2": "Contact", "ft.l5": "Endrika", "ft.whatsapp": "WhatsApp", "ft.h3": "Lalàna", "ft.l8": "Fepetra fampiasana", "ft.l9": "Angona & tsiambaratelo",
    "ft.note1": "© {year} Varotra. Zo rehetra voatokana.", "ft.note2": "Antananarivo 🇲🇬"
  },
  en: {
    title: "Varotra — Offline-first business management for Malagasy retailers",
    "nav.home": "Home", "nav.feat": "Features", "nav.dl": "Download", "nav.faq": "FAQ", "nav.cgu": "Terms", "nav.cta": "Request a demo", "nav.theme": "Switch theme", "nav.lang": "Choose language", "nav.menu": "Open menu",
    "h.t1": "Run your store ", "h.t2": "even offline",
    "h.lead": "Manage sales, inventory, purchasing and accounting in one local app designed for Malagasy retailers.",
    "h.cta2": "Explore the features",
    "s.session": "Register · Today's session", "s.ok": "open", "s.k1l": "Product search", "s.k2l": "Customer selection", "s.k3l": "Checkout", "s.inv": "Stock · Lots & expiry", "s.sync": "up to date", "s.cmd": "Supplier purchase · Receipt", "s.warn": "partial", "s.journal": "Accounting · Generated entry", "s.ok2": "balanced",
    "f.kick": "Features", "f.h2": "From the counter to the accounting journal", "f.intro": "Varotra covers daily store operations and keeps a consistent trail across sales, stock, purchases, finance and accounting.",
    "f1t": "Register & sales", "f1p": "Search, scanning, discounts, mixed payments, change, credit sales, held carts and register closing with the variance accounted for.",
    "f2t": "Products & inventory", "f2p": "SKU, barcodes, variants, lots, FEFO expiry, physical inventory, adjustments, losses, alerts and FIFO/CUMP valuation.",
    "f3t": "Team & permissions", "f3p": "Six system roles, custom roles, account activation and module-level permissions. Changed rights invalidate affected sessions.",
    "f4t": "Purchases & suppliers", "f4p": "Supplier records, orders, partial or complete receipts, lots, debts, payments and attached documents — without automatic order sending.",
    "f5t": "Customers & credit", "f5p": "Customer records, credit limits, credit sales, partial collections and account statements with debit and credit details.",
    "f6t": "Accounting & reports", "f6p": "Automatic entries, trial balance, general ledger, VAT, year-end closing, margins and PDF/CSV exports based on software data.",
    "sy.kick": "Your day with Varotra", "sy.h2": "A well-managed business from opening to close", "sy.intro": "Varotra supports every key moment in your store so you can save time and keep a clear view of your activity.", "sy.promise": "Easy to use, even without Internet",
    "sy1time": "Before opening", "sy1t": "Prepare your day", "sy1p": "Open the till, check available products and instantly find the information your team needs.", "sy1result": "A store ready to sell",
    "sy2time": "During sales", "sy2t": "Check out without slowing the counter", "sy2p": "Find products, apply discounts, accept several payment methods and print a receipt in just a few steps.", "sy2result": "Every sale recorded accurately",
    "sy3time": "At closing", "sy3t": "Close with a complete overview", "sy3p": "Review sales, payments, stock and discrepancies, then view your summary without recounting everything.", "sy3result": "A clear, traceable day",
    "se.kick": "Security", "se.h2": "Controls designed for the store",
    "se1": "Argon2id passwords, PIN, automatic lock and recovery code.",
    "se2": "Granular module permissions and custom roles tailored to the team.",
    "se3": "Sensitive-action audit journal readable by the owner.",
    "se4": "Terminals linked by temporary code and revocable token.",
    "se5": "Local backups with SHA-256 verification and secure restoration.",
    "sep1": "Argon2id · PIN · lock", "sep2": "RBAC · 6 system roles", "sep3": "Audit · sensitive actions traced", "sep4": "Terminal · immediate revocation", "sep5": "Backup · SHA-256 verified",
    "li.kick": "Licences", "li.h2": "Choose the licence for your network", "li.intro": "Each offer is valid for one year and includes access to the management modules, synchronization between authorised workstations and offline activation.",
    "li.period": "per year", "li.choose": "Choose this licence",
    "li.p1.label": "Solo", "li.p1.title": "Single store", "li.p1.desc": "For one establishment with one connected device.", "li.p1.f1": "1 store", "li.p1.f2": "1 device", "li.p1.f3": "Register, inventory, purchases, customers, finance and accounting",
    "li.p2.label": "Commerce", "li.p2.title": "Up to 3 stores", "li.p2.desc": "For several sales points with specialised workstations.", "li.p2.f1": "Up to 3 linked stores", "li.p2.f2": "1 administrator workstation", "li.p2.f3": "2 registers, 1 stock workstation and 1 accountant per store",
    "li.p3.label": "Multi-store", "li.p3.title": "Up to 6 stores", "li.p3.desc": "For a larger network with a dedicated workstation for each function.", "li.p3.f1": "Up to 6 linked stores", "li.p3.f2": "1 administrator workstation", "li.p3.f3": "2 registers, 1 stock workstation and 1 accountant per store",
    "dl.kick": "Download", "dl.h2": "Install Varotra on Windows and Android", "dl.intro": "The Windows version is available to download. The signed Android APK will be published here once it is ready.",
    "dl.wt": "Varotra for Windows", "dl.wp": "Complete desktop application for Windows 10/11: register, inventory, purchases, customers, finance, accounting, reports and local backups.", "dl.wb": "Download for Windows",
    "dl.at": "Varotra for Android", "dl.ap": "The signed Android APK will be available here once published.", "dl.ab": "Android APK coming soon",
    "dl.note": "Need an activation licence?", "dl.notea": "Request it here", "dl.note2": " — annual plans are shown above.",
    "cta.h2": "Manage your store, even without an Internet connection", "cta.p": "Bring sales, inventory, purchasing and accounting together in one solution built for local retailers.", "cta.link": "Request a demo",
    "ct.kick": "Contact", "ct.h2": "Let's talk about your stores", "ct.intro": "A question, a demo, an activation? Fill in the form: we get back to you within one business day.",
    "ct.l1": "Full name", "ct.l2": "E-mail", "ct.l3": "Phone (optional)", "ct.l4": "Subject", "ct.l5": "Your message",
    "ct.ph1": "e.g. Rakoto Jean", "ct.ph2": "e.g. you@store.mg", "ct.ph3": "e.g. +261 34 00 000 00", "ct.ph4": "Describe your stores, the number of registers, your network situation…",
    "ct.e1": "Please tell us your name.", "ct.e2": "Invalid e-mail address.", "ct.e3": "Please write a few words (20 characters minimum).",
    "ct.o1": "Demo request", "ct.o2": "Licence & activation", "ct.o3": "Technical support", "ct.o4": "Installation assistance", "ct.o5": "Other",
    "ct.submit": "Prepare email", "ct.ok": "Your email application should open with your request. Send the email to complete it, or write to contact@varotra.site.", "ct.ch3": "Contact details", "ct.whatsapp": "Message us on WhatsApp",
    "ct.r4": "Mon–Fri, 9am–5pm (local time)",
    "ct.fh3": "Need a demo?", "ct.fp": "Tell us about your activity, payment methods, inventory workflow and team structure.", "ct.fb": "Prepare a request",
    "ct.dh3": "Ready to install?", "ct.dp": "The Windows installer downloads straight from the site. The first-run assistant configures the store before licence activation.", "ct.db": "Go to downloads",
    "fq.kick": "FAQ", "fq.h2": "Frequently asked questions", "fq.intro": "Short answers to the situations we see most. Something missing? The contact form remains the most direct way to reach us.",
    "fq1q": "Does Varotra really work without Internet?", "fq1a": "Yes. Sales, stock movements, purchases and accounting entries are stored locally in SQLite. The software remains usable during an outage; central synchronization is not required for daily operation.",
    "fq2q": "How are sales and stock movements tracked?", "fq2a": "Every movement records its origin: sale, purchase, adjustment, loss or inventory. Stock displays levels, CUMP/FIFO value, alerts and complete history.",
    "fq3q": "Which devices does Varotra run on?", "fq3a": "Varotra is currently a Windows desktop application for Windows 10/11. The official installer is available in the Download section.",
    "fq4q": "Who can see what in the application?", "fq4a": "Six system roles are available: owner, administrator, manager, stock manager, accountant and cashier. Custom roles can be created with module-level permissions.",
    "fq5q": "How do installation and enrolling a new terminal work?", "fq5a": "After installation, the assistant creates the store and administrator account. For central synchronization, the administrator generates a 15-minute code or QR code, then links the terminal with its selected role.",
    "fq6q": "Where is my data stored?", "fq6a": "The SQLite database, files and backups remain on the store computer. Backups can be verified with SHA-256 and restored with a prior safety copy. Local credentials are not replicated by synchronization.",
    "fq7q": "How does Varotra handle suppliers?", "fq7a": "Suppliers are managed locally: records, terms, debts, payments and documents. Orders and receipts are recorded in Purchases. No supplier portal or automatic sending is offered.",
    "fq8q": "Can I consolidate several stores into one accounting?", "fq8a": "Accounting is local to each installation. Central synchronization links terminals to a store, but supplier and customer accounts are not employee roles.",
    "fq9q": "How much does it cost?", "fq9a": "Licences are annual: 200,000 Ar for one store and one device, 300,000 Ar for up to 3 stores, or 500,000 Ar for up to 6 stores.",
    "fq10q": "How do we get started concretely?", "fq10a": "1) Install Varotra. 2) Create the store and administrator account. 3) Configure products, taxes, register and team. 4) Test a sale, purchase, inventory and backup. 5) Activate the licence.",
    "cg.kick": "Terms of use", "cg.h2": "Terms — Varotra", "cg.intro": "These terms govern access to and use of the Varotra software (business management application and related services). By creating an account, enrolling a device or using the application, you accept these terms.",
    "cg.notice": "Note: the body of these terms is published in French, which is the authoritative version; headings are translated for convenience.",
    "cg.t1": "1. Definitions", "cg.t2": "2. Purpose", "cg.t3": "3. Accounts & roles", "cg.t4": "4. Licences", "cg.t5": "5. Store data", "cg.t6": "6. Security", "cg.t7": "7. Support", "cg.t8": "8. Liability", "cg.t9": "9. Termination", "cg.t10": "10. Governing law",
    "cg.h1": "1. Definitions", "cg.h2b": "2. Purpose and scope", "cg.h3": "3. Accounts, roles and User obligations", "cg.h4": "4. Licences and device enrolment", "cg.h5": "5. Store data", "cg.h6": "6. Security and availability", "cg.h7": "7. Support and customer service", "cg.h8": "8. Liability", "cg.h9": "9. Termination", "cg.h10": "10. Governing law and changes",
    "ft.tag": "Sell, track stock and manage accounts—even offline.",
    "ft.h1": "Product", "ft.l2": "Annual licences from 200,000 Ar", "ft.h2": "Contact", "ft.l5": "Form", "ft.whatsapp": "WhatsApp", "ft.h3": "Legal", "ft.l8": "Terms of use", "ft.l9": "Data & privacy",
    "ft.note1": "© {year} Varotra. All rights reserved.", "ft.note2": "Antananarivo 🇲🇬"
  }
  };

  var HTML_KEYS = { "h.lead": true }; // clés contenant du balisage (<strong>)
  var lang = safeGet("varotra-lang") || "fr";
  if (!I18N[lang]) lang = "fr";

  function applyLang(l) {
    if (!I18N[l]) l = "fr";
    lang = l;
    safeSet("varotra-lang", l);
    document.documentElement.lang = l;
    document.title = I18N[l].title;
    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var v = I18N[l][el.dataset.i18n];
      if (v == null) return;
      if (el.dataset.i18n === "ft.note1") v = v.replace("{year}", String(new Date().getFullYear()));
      if (HTML_KEYS[el.dataset.i18n]) el.innerHTML = v; else el.textContent = v;
    });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) {
      var v = I18N[l][el.dataset.i18nPh];
      if (v != null) el.placeholder = v;
    });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var v = I18N[l][el.dataset.i18nAria];
      if (v != null) el.setAttribute("aria-label", v);
    });
    if (langCode) langCode.textContent = l.toUpperCase();
    document.querySelectorAll("#langMenu button, .mm-lang").forEach(function (b) {
      b.classList.toggle("sel", b.dataset.lang === l);
    });
    closeLangMenu();
  }

  /* ---------- Langue : menu déroulant ---------- */
  function closeLangMenu() {
    if (!langMenu) return;
    langMenu.classList.remove("open");
    langBtn.setAttribute("aria-expanded", "false");
  }
  if (langBtn && langMenu) {
    langBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      var open = langMenu.classList.toggle("open");
      langBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.querySelectorAll("#langMenu button, .mm-lang").forEach(function (b) {
      b.addEventListener("click", function () { applyLang(b.dataset.lang); });
    });
    document.addEventListener("click", function (e) {
      if (!langMenu.contains(e.target) && e.target !== langBtn) closeLangMenu();
    });
  }

  /* ---------- Thème sombre / clair ---------- */
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    document.documentElement.style.colorScheme = t;
    safeSet("varotra-theme", t);
  }
  if (!safeGet("varotra-theme")) {
    safeSet("varotra-theme", document.documentElement.dataset.theme || "dark");
  }
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
    });
  }

  /* ---------- Révélation au scroll (IntersectionObserver) ---------- */
  var io = "IntersectionObserver" in window
    ? new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          e.target.classList.add("vis");
          io.unobserve(e.target);
        });
      }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" })
    : null;

  function observeReveals(root) {
    var elements = (root || document).querySelectorAll(".reveal:not(.vis)");
    if (!io) {
      elements.forEach(function (el) {
        el.classList.add("vis");
      });
      return;
    }
    elements.forEach(function (el) { io.observe(el); });
  }

  /* ---------- Accordéon FAQ ---------- */
  document.querySelectorAll(".faq-q").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var item = btn.closest(".faq-item");
      var open = item.classList.contains("open");
      document.querySelectorAll(".faq-item.open").forEach(function (o) {
        o.classList.remove("open");
        o.querySelector(".faq-a").style.maxHeight = null;
        o.querySelector(".faq-q").setAttribute("aria-expanded", "false");
      });
      if (!open) {
        item.classList.add("open");
        var a = item.querySelector(".faq-a");
        a.style.maxHeight = a.scrollHeight + "px";
        btn.setAttribute("aria-expanded", "true");
      }
    });
  });

  /* ---------- Menu mobile ---------- */
  function closeMenu() {
    mobileMenu.classList.remove("open");
    burger.setAttribute("aria-expanded", "false");
  }
  burger.addEventListener("click", function () {
    var open = mobileMenu.classList.toggle("open");
    burger.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", function (e) {
    if (!mobileMenu.contains(e.target) && !burger.contains(e.target)) closeMenu();
  });

  /* ---------- Routage par hash (#/, #/contact, #/faq, #/cgu) ---------- */
  var ROUTES = ["#/", "#/contact", "#/faq", "#/cgu"];
  var PAGE_OF = { "#/": "page-/", "#/contact": "page-contact", "#/faq": "page-faq", "#/cgu": "page-cgu" };
  function currentRoute() {
    var h = location.hash || "#/";
    return ROUTES.indexOf(h) !== -1 ? h : "#/";
  }
  function syncScrollAfterRoute(route) {
    var hashTarget = window.__pendingScroll;
    window.__pendingScroll = null;
    if (hashTarget) {
      var t = document.getElementById(hashTarget);
      if (t) { t.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" }); return; }
    }
    if (route === "#/") return;
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  function showPage(route) {
    var pageId = PAGE_OF[route];
    pages.forEach(function (p) { p.classList.toggle("active", p.id === pageId); });
    document.querySelectorAll("[data-route]").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-route") === route && !a.hasAttribute("data-scroll"));
    });
    closeMenu();
    syncScrollAfterRoute(route);
    observeReveals();
    onScroll();
  }
  document.querySelectorAll("[data-route]").forEach(function (a) {
    a.addEventListener("click", function () {
      var sc = a.getAttribute("data-scroll");
      if (!sc) return;
      window.__pendingScroll = sc;
      // Déjà sur la bonne page : le hash ne change pas, il faut défiler soi-même.
      if (currentRoute() === a.getAttribute("data-route")) {
        var t = document.getElementById(sc);
        if (t) t.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
    });
  });
  window.addEventListener("hashchange", function () { showPage(currentRoute()); });

  /* ---------- Liens toc CGU depuis le footer ---------- */
  document.querySelectorAll("[data-toc]").forEach(function (a) {
    a.addEventListener("click", function () {
      var id = a.getAttribute("data-toc");
      if (currentRoute() !== "#/cgu") {
        window.__pendingScroll = id;
        location.hash = "#/cgu";
      } else {
        var t = document.getElementById(id);
        if (t) t.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      }
    });
  });

  /* ---------- Topnav flottant + barre de progression ---------- */
  function onScroll() {
    var y = window.scrollY;
    topnav.classList.toggle("scrolled", y > 24);
    var max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.width = (max > 0 ? (y / max) * 100 : 0) + "%";
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- Formulaire de contact (validation locale) ---------- */
  var form = document.getElementById("contactForm");
  if (form) {
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var ok = true;
      var nom = form.querySelector("#c-nom");
      var mail = form.querySelector("#c-email");
      var msg = form.querySelector("#c-msg");
      function mark(el, valid) {
        el.closest(".field").classList.toggle("invalid", !valid);
        if (!valid) ok = false;
      }
      mark(nom, nom.value.trim().length >= 2);
      mark(mail, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail.value.trim()));
      mark(msg, msg.value.trim().length >= 20);
      if (ok) {
        var sujet = form.querySelector("#c-sujet").value;
        var telephone = form.querySelector("#c-tel").value.trim();
        var body = [
          "Nom : " + nom.value.trim(),
          "E-mail : " + mail.value.trim(),
          telephone ? "Téléphone : " + telephone : "",
          "",
          msg.value.trim()
        ].filter(function (line) { return line !== ""; }).join("\n");
        var mailto = "mailto:contact@varotra.site?subject=" +
          encodeURIComponent("[Varotra] " + sujet) + "&body=" + encodeURIComponent(body);
        form.querySelector("#contactOk").classList.add("show");
        window.location.href = mailto;
      } else {
        var first = form.querySelector(".field.invalid input, .field.invalid textarea");
        if (first) first.focus();
      }
    });
    ["c-nom", "c-email", "c-msg"].forEach(function (id) {
      var el = document.getElementById(id);
      el.addEventListener("input", function () { el.closest(".field").classList.remove("invalid"); });
    });
  }

  /* ---------- Initialisation ---------- */
  observeReveals();
  showPage(currentRoute());
  applyLang(lang);
  onScroll();
})();
